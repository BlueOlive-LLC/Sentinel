// Mocked: these tests use the MockDidit simulator built from Didit's public
// docs. They do not prove compatibility with the real Didit service.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { DiditApiError, DiditProvider, normalizeDecision, normalizeStatus } from '@blueolive/sentinel-provider-didit';
import { MockDidit } from '@blueolive/sentinel-provider-didit/testing';

const NOW = new Date('2026-12-01T12:00:00Z');
const cfg = { apiKey: 'sk_test_mock', webhookSecret: 'whsec_mock', workflowId: 'wf-0001' };

let mock: MockDidit;
let didit: DiditProvider;

beforeEach(() => {
  mock = new MockDidit({ ...cfg, now: () => NOW });
  didit = new DiditProvider({ ...cfg, baseUrl: mock.baseUrl, fetch: mock.fetch, now: () => NOW });
});

describe('DiditProvider: configuration', () => {
  it('requires api key, workflow and webhook secret', () => {
    expect(() => new DiditProvider({ ...cfg, apiKey: '' })).toThrow(/apiKey/);
    expect(() => new DiditProvider({ ...cfg, workflowId: '' })).toThrow(/workflowId/);
    expect(() => new DiditProvider({ ...cfg, webhookSecret: [] })).toThrow(/webhookSecret/);
  });
});

describe('DiditProvider: sessions', () => {
  it('creates a session with the documented request shape', async () => {
    const session = await didit.createSession({
      referenceId: 'ver_1',
      returnUrl: 'https://app.example.com/kyc/done',
      locale: 'en',
      expectedDetails: { firstName: 'Jordan', lastName: 'Reyes', dateOfBirth: '1990-05-17' },
      metadata: { externalReference: 'applicant-42' },
    });
    const req = mock.requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/v3/session/');
    expect(req.headers['x-api-key']).toBe('sk_test_mock');
    expect(req.body).toEqual({
      workflow_id: 'wf-0001',
      vendor_data: 'ver_1',
      callback: 'https://app.example.com/kyc/done',
      language: 'en',
      metadata: { externalReference: 'applicant-42' },
      expected_details: { first_name: 'Jordan', last_name: 'Reyes', date_of_birth: '1990-05-17' },
    });
    expect(session).toMatchObject({ provider: 'didit', status: 'pending' });
    expect(session.url).toMatch(/\/session\//);
    expect(session.providerSessionId).toBe([...mock.sessions.keys()][0]);
  });

  it('surfaces API errors with status and Retry-After', async () => {
    const bad = new DiditProvider({ ...cfg, apiKey: 'wrong', baseUrl: mock.baseUrl, fetch: mock.fetch });
    await expect(bad.createSession({ referenceId: 'x' })).rejects.toMatchObject({ name: 'DiditApiError', status: 401 });

    const limited = new DiditProvider({
      ...cfg,
      fetch: async () => new Response('{"detail":"slow down"}', { status: 429, headers: { 'retry-after': '7' } }),
    });
    const err = await limited.createSession({ referenceId: 'x' }).catch((e) => e);
    expect(err).toBeInstanceOf(DiditApiError);
    expect(err.retryAfterSeconds).toBe(7);
  });

  it('rejects a create response without session_id or url', async () => {
    const odd = new DiditProvider({ ...cfg, fetch: async () => new Response('{"status":"Not Started"}', { status: 201 }) });
    await expect(odd.createSession({ referenceId: 'x' })).rejects.toThrow(DiditApiError);
  });

  it('fetches and normalizes an approved decision (document, liveness, face match)', async () => {
    const { providerSessionId } = await didit.createSession({ referenceId: 'ver_1' });
    mock.complete(providerSessionId, 'approve');
    const result = await didit.getResult(providerSessionId);
    expect(mock.requests.at(-1)!.path).toBe(`/v3/session/${providerSessionId}/decision/`);
    expect(result).toMatchObject({
      provider: 'didit',
      providerSessionId,
      status: 'completed',
      outcome: 'passed',
      checks: [
        { check: 'document', outcome: 'passed' },
        { check: 'liveness', outcome: 'passed', score: 91.5 },
        { check: 'face_match', outcome: 'passed', score: 88.2 },
      ],
      person: { firstName: 'Jordan', lastName: 'Reyes', dateOfBirth: '1990-05-17', documentCountry: 'USA', documentNumberLast4: '2345' },
    });
    expect(JSON.stringify(result)).not.toContain('X00012345'); // full document number is not kept
    expect(result.completedAt).toBe(NOW.toISOString()); // from decision_trace.decided_at
  });

  it('normalizes declines and reviews with findings', async () => {
    const { providerSessionId: a } = await didit.createSession({ referenceId: 'a' });
    mock.complete(a, 'decline_face_match');
    const declined = await didit.getResult(a);
    expect(declined).toMatchObject({ status: 'completed', outcome: 'failed' });
    expect(declined.checks.find((c) => c.check === 'face_match')).toMatchObject({
      outcome: 'failed',
      findings: [{ code: 'DIDIT_LOW_FACE_MATCH_SIMILARITY', severity: 'critical' }],
    });

    const { providerSessionId: b } = await didit.createSession({ referenceId: 'b' });
    mock.complete(b, 'review_liveness');
    const review = await didit.getResult(b);
    expect(review).toMatchObject({ status: 'in_review', outcome: 'inconclusive' });
    expect(review.checks.find((c) => c.check === 'liveness')!.findings[0]).toMatchObject({
      code: 'DIDIT_LOW_LIVENESS_SCORE',
      severity: 'warning',
    });
  });

  it('deletes session data with a privacy erasure instruction', async () => {
    const { providerSessionId } = await didit.createSession({ referenceId: 'ver_1' });
    await didit.deleteSessionData(providerSessionId);
    expect(mock.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      path: `/v3/session/${providerSessionId}/delete/`,
      body: { deletion_instruction: 'privacy_erasure' },
    });
    await expect(didit.getResult(providerSessionId)).rejects.toMatchObject({ status: 404 });
  });
});

describe('normalization', () => {
  it('maps every documented Didit status', () => {
    const map = Object.fromEntries(
      ['Not Started', 'In Progress', 'Approved', 'Declined', 'In Review', 'Awaiting User', 'Resubmitted', 'Expired', 'Abandoned', 'Kyc Expired'].map(
        (s) => [s, `${normalizeStatus(s).status}/${normalizeStatus(s).outcome}`],
      ),
    );
    expect(map).toEqual({
      'Not Started': 'pending/pending',
      'In Progress': 'in_progress/pending',
      Approved: 'completed/passed',
      Declined: 'completed/failed',
      'In Review': 'in_review/inconclusive',
      'Awaiting User': 'in_progress/pending',
      Resubmitted: 'resubmission_required/pending',
      Expired: 'expired/inconclusive',
      Abandoned: 'abandoned/inconclusive',
      'Kyc Expired': 'expired/inconclusive',
    });
  });

  it('normalizes an unfinished decision with the real response structure (null features, no checks)', () => {
    // Structure of a real Didit sandbox response (2026-12-01); all values fictional.
    const unfinished = {
      session_id: '00000000-0000-4000-8000-00000000a003', session_kind: 'user', status: 'Not Started',
      decision_trace: { status: 'Not Started', decided_by: null, decided_at: null },
      id_verifications: null, liveness_checks: null, face_matches: null, environment: 'sandbox',
      vendor_data: 'ver_fictional_0003', metadata: { externalReference: 'applicant-fictional-0003' },
    };
    expect(normalizeDecision(unfinished, 'x')).toEqual({
      provider: 'didit', providerSessionId: '00000000-0000-4000-8000-00000000a003', status: 'pending', outcome: 'pending', checks: [], findings: [],
    });
  });

  it('normalizes a completed decision with the real response structure (document, liveness, face match)', () => {
    // Regression for the real sandbox validation: structure from a real response, fictional values.
    const real = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/didit-approved.sanitized.json', import.meta.url)), 'utf8'));
    expect(normalizeDecision(real, 'x')).toEqual({
      provider: 'didit',
      providerSessionId: '00000000-0000-4000-8000-00000000a001',
      status: 'completed',
      outcome: 'passed',
      checks: [
        { check: 'document', outcome: 'passed', findings: [] },
        { check: 'liveness', outcome: 'passed', score: 99, findings: [] },
        { check: 'face_match', outcome: 'passed', score: 95, findings: [] },
      ],
      findings: [],
      person: { firstName: 'Avery', lastName: 'Example', dateOfBirth: '1985-01-01', documentType: 'Passport', documentCountry: 'UTO', documentNumberLast4: '4242' },
      completedAt: '2030-01-15T09:05:00.000Z',
    });
  });

  it('treats an unknown status as in review and flags it', () => {
    const r = normalizeDecision({ status: 'Something New' }, 's1');
    expect(r).toMatchObject({ status: 'in_review', outcome: 'inconclusive', findings: [{ code: 'PROVIDER_STATUS_UNKNOWN' }] });
  });

  it('accepts the older singular feature shape and uses the latest array item', () => {
    const v2 = normalizeDecision(
      { status: 'Approved', id_verification: { status: 'Approved' }, liveness: { status: 'Approved', score: 80 }, face_match: { status: 'Approved' } },
      's1',
    );
    expect(v2.checks.map((c) => c.check)).toEqual(['document', 'liveness', 'face_match']);
    const resub = normalizeDecision(
      { status: 'Approved', face_matches: [{ status: 'Declined' }, { status: 'Approved', score: 90 }] },
      's1',
    );
    expect(resub.checks[0]).toMatchObject({ check: 'face_match', outcome: 'passed', score: 90 });
  });
});

describe('DiditProvider: webhook security', () => {
  const signedApprove = async () => {
    const { providerSessionId } = await didit.createSession({ referenceId: 'ver_1' });
    return { providerSessionId, webhook: mock.complete(providerSessionId, 'approve') };
  };

  it('accepts a correctly signed, fresh webhook and parses it', async () => {
    const { providerSessionId, webhook } = await signedApprove();
    expect(await didit.verifyWebhook(webhook)).toBe(true);
    expect(didit.parseWebhook(webhook)).toMatchObject({
      provider: 'didit',
      eventId: webhook.body.event_id,
      providerSessionId,
      referenceId: 'ver_1',
      status: 'completed',
      occurredAt: NOW.toISOString(),
    });
  });

  it('accepts a Buffer body and header names in any case', async () => {
    const { webhook } = await signedApprove();
    const headers = Object.fromEntries(Object.entries(webhook.headers).map(([k, v]) => [k.toUpperCase(), v]));
    expect(await didit.verifyWebhook({ rawBody: Buffer.from(webhook.rawBody), headers })).toBe(true);
  });

  it('rejects a tampered body', async () => {
    const { webhook } = await signedApprove();
    const tampered = webhook.rawBody.replace('"Approved"', '"Declined"');
    expect(await didit.verifyWebhook({ ...webhook, rawBody: tampered })).toBe(false);
  });

  it('rejects a re-serialized body (signature covers exact bytes)', async () => {
    const { webhook } = await signedApprove();
    const reserialized = JSON.stringify(JSON.parse(webhook.rawBody), null, 2);
    expect(await didit.verifyWebhook({ ...webhook, rawBody: reserialized })).toBe(false);
  });

  it('rejects a wrong secret, a missing signature and a malformed signature', async () => {
    const { webhook } = await signedApprove();
    const wrong = { ...webhook.headers, 'x-signature': mock.sign(webhook.rawBody, 'not-the-secret') };
    expect(await didit.verifyWebhook({ rawBody: webhook.rawBody, headers: wrong })).toBe(false);
    const { 'x-signature': _drop, ...missing } = webhook.headers;
    expect(await didit.verifyWebhook({ rawBody: webhook.rawBody, headers: missing })).toBe(false);
    expect(await didit.verifyWebhook({ rawBody: webhook.rawBody, headers: { ...webhook.headers, 'x-signature': 'zz' } })).toBe(false);
  });

  it('rejects stale or future webhooks (replay protection)', async () => {
    const { providerSessionId } = await signedApprove();
    const session = mock.sessions.get(providerSessionId)!;
    const nowSec = Math.floor(NOW.getTime() / 1000);
    expect(await didit.verifyWebhook(mock.webhookFor(session, { timestamp: nowSec - 301 }))).toBe(false);
    expect(await didit.verifyWebhook(mock.webhookFor(session, { timestamp: nowSec + 301 }))).toBe(false);
    expect(await didit.verifyWebhook(mock.webhookFor(session, { timestamp: nowSec - 299 }))).toBe(true);
  });

  it('rejects an old signed body replayed with a fresh X-Timestamp header', async () => {
    const { providerSessionId } = await signedApprove();
    const session = mock.sessions.get(providerSessionId)!;
    const old = mock.webhookFor(session, { timestamp: Math.floor(NOW.getTime() / 1000) - 3600 });
    const replay = { ...old, headers: { ...old.headers, 'x-timestamp': String(Math.floor(NOW.getTime() / 1000)) } };
    expect(await didit.verifyWebhook(replay)).toBe(false);
  });

  it('supports secret rotation (X-Signature-Previous and several configured secrets)', async () => {
    const { webhook } = await signedApprove();
    const rotated = new DiditProvider({ ...cfg, webhookSecret: 'whsec_new', fetch: mock.fetch, now: () => NOW });
    const headers = { ...webhook.headers, 'x-signature': mock.sign(webhook.rawBody, 'whsec_other'), 'x-signature-previous': webhook.headers['x-signature']! };
    expect(await rotated.verifyWebhook({ rawBody: webhook.rawBody, headers })).toBe(false);
    const both = new DiditProvider({ ...cfg, webhookSecret: ['whsec_new', 'whsec_mock'], fetch: mock.fetch, now: () => NOW });
    expect(await both.verifyWebhook({ rawBody: webhook.rawBody, headers })).toBe(true);
  });

  it('never throws on garbage input', async () => {
    const sig = mock.sign('not json');
    expect(await didit.verifyWebhook({ rawBody: 'not json', headers: { 'x-signature': sig } })).toBe(false);
    expect(await didit.verifyWebhook({ rawBody: new Uint8Array(), headers: {} })).toBe(false);
  });

  it('parses a webhook envelope with the real structure (uses timestamp, not the older session created_at)', async () => {
    const real = readFileSync(fileURLToPath(new URL('./fixtures/didit-webhook-envelope.sanitized.json', import.meta.url)), 'utf8');
    const event = didit.parseWebhook({ rawBody: real, headers: {} });
    expect(event).toEqual({
      provider: 'didit',
      eventId: '00000000-0000-4000-8000-00000000e001',
      providerSessionId: '00000000-0000-4000-8000-00000000a002',
      referenceId: 'ver_fictional_0002',
      status: 'completed',
      occurredAt: new Date(1894000000 * 1000).toISOString(),
    });
    // Freshness uses the signed body timestamp; created_at (session creation) is ~4 minutes older.
    const body = JSON.parse(real);
    expect(body.timestamp - body.created_at).toBeGreaterThan(200);
    const at = (sec: number) => new DiditProvider({ ...cfg, fetch: mock.fetch, now: () => new Date(sec * 1000) });
    const signed = { rawBody: real, headers: { 'x-signature': mock.sign(real), 'x-timestamp': String(body.timestamp) } };
    await expect(at(body.timestamp + 60).verifyWebhook(signed)).resolves.toBe(true);
    await expect(at(body.timestamp + 301).verifyWebhook(signed)).resolves.toBe(false);
  });

  it('refuses to parse a webhook without a session id', () => {
    expect(() => didit.parseWebhook({ rawBody: '{"webhook_type":"user.status.updated"}', headers: {} })).toThrow(/session_id/);
  });
});
