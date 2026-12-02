// Provider-agnostic tests of the KYC verification URL flow, using a fake IKYC.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InMemoryEvidenceStore,
  InMemoryVerificationSessionStore,
  KycVerificationFlow,
  hashLinkToken,
  type IKYC,
  type IdentityCheckName,
  type IdentityVerificationResult,
  type KycWebhookRequest,
  type VerificationResultEvent,
} from '@blueolive/sentinel-core';

class FakeKyc implements IKYC {
  readonly name = 'fake';
  created: string[] = [];
  results = new Map<string, IdentityVerificationResult>();
  deleted: string[] = [];

  async createSession(input: { referenceId: string }) {
    this.created.push(input.referenceId);
    const id = `fake-${input.referenceId}`;
    return { provider: this.name, providerSessionId: id, url: `https://kyc.fake/s/${id}`, status: 'pending' as const };
  }
  async getResult(id: string) {
    return this.results.get(id) ?? { provider: 'fake', providerSessionId: id, status: 'in_progress' as const, outcome: 'pending' as const, checks: [], findings: [] };
  }
  async verifyWebhook(r: KycWebhookRequest) {
    return r.headers['x-fake-signature'] === 'valid';
  }
  parseWebhook(r: KycWebhookRequest) {
    const b = JSON.parse(String(r.rawBody));
    return { provider: 'fake', eventId: b.eventId, providerSessionId: b.sessionId, referenceId: b.ref, status: 'completed' as const, occurredAt: '2026-12-01T12:00:00Z' };
  }
  async deleteSessionData(id: string) {
    this.deleted.push(id);
  }
}

const passed = (id: string, checks: readonly IdentityCheckName[] = ['document', 'liveness', 'face_match']): IdentityVerificationResult => ({
  provider: 'fake',
  providerSessionId: id,
  status: 'completed',
  outcome: 'passed',
  checks: checks.map((check) => ({ check, outcome: 'passed' as const, findings: [] })),
  person: { firstName: 'Jordan', lastName: 'Reyes' },
  findings: [],
  completedAt: '2026-12-01T12:00:00.000Z',
});

const webhook = (sessionId: string, eventId: string, ref?: string): KycWebhookRequest => ({
  rawBody: JSON.stringify({ eventId, sessionId, ref }),
  headers: { 'x-fake-signature': 'valid' },
});

let clock: Date;
let provider: FakeKyc;
let sessions: InMemoryVerificationSessionStore;
let evidence: InMemoryEvidenceStore;
let events: VerificationResultEvent[];
let flow: KycVerificationFlow;
let n: number;

const makeFlow = (extra: Partial<ConstructorParameters<typeof KycVerificationFlow>[0]> = {}) =>
  new KycVerificationFlow({
    provider,
    sessions,
    evidence,
    linkBaseUrl: 'https://app.example.com/verify/',
    now: () => clock,
    newId: () => `ver_${++n}`,
    onResult: (e) => {
      events.push(e);
    },
    ...extra,
  });

const tokenOf = (url: string) => url.split('/').pop()!;

beforeEach(() => {
  clock = new Date('2026-12-01T10:00:00Z');
  provider = new FakeKyc();
  sessions = new InMemoryVerificationSessionStore();
  evidence = new InMemoryEvidenceStore();
  events = [];
  n = 0;
  flow = makeFlow();
});

describe('createVerification', () => {
  it('issues a unique, unguessable, expiring link for an external reference', async () => {
    const a = await flow.createVerification({ externalReference: 'applicant-42' });
    const b = await flow.createVerification({ externalReference: 'applicant-42' });
    expect(a.url).toMatch(/^https:\/\/app\.example\.com\/verify\/[A-Za-z0-9_-]{43}$/);
    expect(a.url).not.toBe(b.url);
    expect(a.expiresAt).toBe('2026-12-02T10:00:00.000Z');
    expect(a.verification).toMatchObject({ id: 'ver_1', externalReference: 'applicant-42', status: 'created', outcome: 'pending' });
    expect(provider.created).toEqual([]); // provider session is created lazily on first open
  });

  it('stores only a hash of the link token', async () => {
    const { url, verification } = await flow.createVerification({ externalReference: 'applicant-42' });
    const stored = (await sessions.get(verification.id))!;
    expect(JSON.stringify(stored)).not.toContain(tokenOf(url));
    expect(stored.linkTokenHash).toBe(await hashLinkToken(tokenOf(url)));
    expect(JSON.stringify(await flow.getVerification(verification.id))).not.toContain(stored.linkTokenHash);
  });

  it('validates input', async () => {
    await expect(flow.createVerification({ externalReference: ' ' })).rejects.toThrow(/externalReference/);
    await expect(flow.createVerification({ externalReference: 'x', linkTtlSeconds: 0 })).rejects.toThrow(/positive/);
    expect(() => makeFlow({ linkBaseUrl: 'not a url' })).toThrow();
  });
});

describe('openVerificationLink', () => {
  it('creates the provider session on first open and reuses it afterwards', async () => {
    const { url } = await flow.createVerification({ externalReference: 'applicant-42', returnUrl: 'https://app.example.com/done' });
    const first = await flow.openVerificationLink(tokenOf(url));
    const second = await flow.openVerificationLink(tokenOf(url));
    expect(first).toEqual({ kind: 'redirect', url: 'https://kyc.fake/s/fake-ver_1', verificationId: 'ver_1' });
    expect(second).toEqual(first);
    expect(provider.created).toEqual(['ver_1']);
    expect(await flow.getVerification('ver_1')).toMatchObject({ status: 'pending', linkFirstOpenedAt: '2026-12-01T10:00:00.000Z' });
  });

  it('handles two simultaneous opens without losing the stored session', async () => {
    const { url } = await flow.createVerification({ externalReference: 'applicant-42' });
    const [a, b] = await Promise.all([flow.openVerificationLink(tokenOf(url)), flow.openVerificationLink(tokenOf(url))]);
    expect(a).toMatchObject({ kind: 'redirect' });
    expect(b).toMatchObject({ kind: 'redirect', url: (a as { url: string }).url });
    expect((await sessions.get('ver_1'))!.providerSessionId).toBe('fake-ver_1');
  });

  it('rejects unknown, malformed and expired links', async () => {
    expect(await flow.openVerificationLink('short')).toEqual({ kind: 'invalid' });
    expect(await flow.openVerificationLink('A'.repeat(43))).toEqual({ kind: 'invalid' });
    const { url } = await flow.createVerification({ externalReference: 'applicant-42', linkTtlSeconds: 60 });
    clock = new Date('2026-12-01T10:01:00Z');
    expect(await flow.openVerificationLink(tokenOf(url))).toMatchObject({ kind: 'expired', verificationId: 'ver_1' });
    expect(provider.created).toEqual([]);
  });

  it('does not restart a verification that was already submitted', async () => {
    const { url } = await flow.createVerification({ externalReference: 'applicant-42', returnUrl: 'https://app.example.com/done' });
    await flow.openVerificationLink(tokenOf(url));
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    expect(await flow.openVerificationLink(tokenOf(url))).toEqual({
      kind: 'already_submitted',
      verificationId: 'ver_1',
      status: 'completed',
      returnUrl: 'https://app.example.com/done',
    });
  });
});

describe('handleWebhook and results', () => {
  const opened = async () => {
    const created = await flow.createVerification({ externalReference: 'applicant-42' });
    await flow.openVerificationLink(tokenOf(created.url));
    return created;
  };

  it('returns a normalized result and writes an evidence record', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    expect(await flow.handleWebhook(webhook('fake-ver_1', 'e1'))).toEqual({ status: 'processed', verificationId: 'ver_1', changed: true });

    const view = (await flow.getVerification('ver_1'))!;
    expect(view).toMatchObject({ status: 'completed', outcome: 'passed', evidenceRecordId: 'ver_1.3' });
    expect(view.result?.checks.map((c) => c.check)).toEqual(['document', 'liveness', 'face_match']);

    const history = await flow.getEvidenceHistory('ver_1');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      kind: 'identity',
      subject: { type: 'person', id: 'applicant-42' },
      method: 'kyc_provider',
      evidence: [{ kind: 'provider_session', ref: 'fake-ver_1', source: 'fake' }],
      result: { outcome: 'passed' },
    });
    expect(JSON.stringify(history[0])).not.toContain('Jordan'); // no personal data in evidence

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ previousStatus: 'pending', verification: { status: 'completed' }, evidenceRecord: { id: 'ver_1.3' } });
  });

  it('rejects a bad signature without touching state', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    const forged = { ...webhook('fake-ver_1', 'e1'), headers: { 'x-fake-signature': 'forged' } };
    expect(await flow.handleWebhook(forged)).toEqual({ status: 'rejected', reason: 'invalid_signature' });
    expect((await flow.getVerification('ver_1'))!.status).toBe('pending');
    expect(await evidence.listBySubject({ type: 'person', id: 'applicant-42' })).toEqual([]);
  });

  it('acknowledges an authentic event it does not use (e.g. a provider test event)', async () => {
    expect(await flow.handleWebhook({ rawBody: 'nope', headers: { 'x-fake-signature': 'valid' } })).toEqual({
      status: 'ignored',
      reason: 'unsupported_event',
    });
  });

  it('ignores duplicate deliveries of the same event', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    expect((await flow.handleWebhook(webhook('fake-ver_1', 'e1'))).status).toBe('processed');
    expect(await flow.handleWebhook(webhook('fake-ver_1', 'e1'))).toEqual({ status: 'duplicate', eventId: 'e1' });
    expect(await flow.getEvidenceHistory('ver_1')).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it('handles concurrent duplicate deliveries with one evidence record', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    const results = await Promise.all([1, 2, 3].map(() => flow.handleWebhook(webhook('fake-ver_1', 'e1'))));
    expect(results.filter((r) => r.status === 'processed')).toHaveLength(1);
    expect(await flow.getEvidenceHistory('ver_1')).toHaveLength(1);
  });

  it('a new event with no change is processed but writes nothing', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    expect(await flow.handleWebhook(webhook('fake-ver_1', 'e2'))).toEqual({ status: 'processed', verificationId: 'ver_1', changed: false });
    expect(await flow.getEvidenceHistory('ver_1')).toHaveLength(1);
  });

  it('is safe against out-of-order webhooks because it re-fetches the current result', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await flow.handleWebhook(webhook('fake-ver_1', 'late-approved'));
    // An older "in progress" event arrives late; the provider still reports approved.
    await flow.handleWebhook(webhook('fake-ver_1', 'early-in-progress'));
    expect((await flow.getVerification('ver_1'))!.status).toBe('completed');
  });

  it('ignores webhooks for sessions it does not know', async () => {
    expect(await flow.handleWebhook(webhook('someone-else', 'e9'))).toEqual({ status: 'ignored', reason: 'unknown_session', eventId: 'e9' });
  });

  it('matches by reference id when the webhook beats the stored provider session id', async () => {
    await flow.createVerification({ externalReference: 'applicant-42' });
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    const r = await flow.handleWebhook(webhook('fake-ver_1', 'e1', 'ver_1'));
    expect(r).toMatchObject({ status: 'processed', verificationId: 'ver_1' });
    expect((await sessions.get('ver_1'))!.providerSessionId).toBe('fake-ver_1');
  });

  it('keeps history when a reviewer changes the decision (supersedes, never overwrites)', async () => {
    await opened();
    provider.results.set('fake-ver_1', { ...passed('fake-ver_1'), status: 'in_review', outcome: 'inconclusive' });
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await flow.handleWebhook(webhook('fake-ver_1', 'e2'));

    const history = await flow.getEvidenceHistory('ver_1');
    expect(history.map((r) => r.result.outcome)).toEqual(['inconclusive', 'passed']);
    expect(history[1]!.supersedes).toBe(history[0]!.id);
    expect(events.map((e) => `${e.previousStatus}->${e.verification.status}`)).toEqual(['pending->in_review', 'in_review->completed']);
  });

  it('fails a provider approval that is missing a required check', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1', ['document', 'face_match']));
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    const view = (await flow.getVerification('ver_1'))!;
    expect(view.outcome).toBe('failed');
    expect(view.result!.findings).toEqual([expect.objectContaining({ code: 'REQUIRED_CHECK_MISSING', severity: 'critical' })]);
  });

  it('fails an approval whose required check failed', async () => {
    await opened();
    const r = passed('fake-ver_1');
    r.checks[2] = { check: 'face_match', outcome: 'failed', findings: [] };
    provider.results.set('fake-ver_1', r);
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    expect((await flow.getVerification('ver_1'))!.result!.findings[0]!.code).toBe('REQUIRED_CHECK_FAILED');
    expect((await flow.getVerification('ver_1'))!.outcome).toBe('failed');
  });

  it('retries onResult until it succeeds (at-least-once)', async () => {
    const onResult = vi.fn().mockRejectedValueOnce(new Error('consumer down')).mockResolvedValue(undefined);
    flow = makeFlow({ onResult });
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await expect(flow.handleWebhook(webhook('fake-ver_1', 'e1'))).rejects.toThrow('consumer down');
    // Provider retries the same event: state is already stored, notification is retried.
    expect(await flow.handleWebhook(webhook('fake-ver_1', 'e1'))).toMatchObject({ status: 'processed', changed: false });
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(await flow.getEvidenceHistory('ver_1')).toHaveLength(1);
    expect((await sessions.get('ver_1'))!.notificationPending).toBe(false);
  });

  it('supports polling with refreshVerification instead of webhooks', async () => {
    await opened();
    expect(await flow.refreshVerification('ver_1')).toBe(true); // pending -> in_progress
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    expect(await flow.refreshVerification('ver_1')).toBe(true);
    expect(await flow.refreshVerification('ver_1')).toBe(false);
    expect((await flow.getVerification('ver_1'))!.outcome).toBe('passed');
  });

  it('lists verifications per external reference and erases personal data', async () => {
    await opened();
    provider.results.set('fake-ver_1', passed('fake-ver_1'));
    await flow.handleWebhook(webhook('fake-ver_1', 'e1'));
    clock = new Date('2026-12-01T11:00:00Z');
    await flow.createVerification({ externalReference: 'applicant-42' });
    expect((await flow.listVerifications('applicant-42')).map((v) => v.id)).toEqual(['ver_2', 'ver_1']);

    await flow.erasePersonalData('ver_1');
    expect(provider.deleted).toEqual(['fake-ver_1']);
    expect((await flow.getVerification('ver_1'))!.result!.person).toBeUndefined();
    expect(await flow.getEvidenceHistory('ver_1')).toHaveLength(1); // evidence is kept
  });
});
