// Complete KYC lifecycle: KycVerificationFlow + DiditProvider + MockDidit (simulated API).
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryEvidenceStore, InMemoryVerificationSessionStore, KycVerificationFlow } from '@blueolive/sentinel-core';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';
import { MockDidit } from '@blueolive/sentinel-provider-didit/testing';

const cfg = { apiKey: 'sk_test_mock', webhookSecret: 'whsec_mock', workflowId: 'wf-0001' };
let mock: MockDidit;
let flow: KycVerificationFlow;

beforeEach(() => {
  mock = new MockDidit(cfg);
  const didit = new DiditProvider({ ...cfg, baseUrl: mock.baseUrl, fetch: mock.fetch });
  flow = new KycVerificationFlow({
    provider: didit,
    sessions: new InMemoryVerificationSessionStore(),
    evidence: new InMemoryEvidenceStore(),
    linkBaseUrl: 'https://network.example.org/kyc/verify',
  });
});

const start = async (scenario: Parameters<MockDidit['complete']>[1]) => {
  const { url, verification } = await flow.createVerification({
    externalReference: 'member-applicant-7',
    returnUrl: 'https://network.example.org/kyc/done',
    expectedDetails: { firstName: 'Jordan', lastName: 'Reyes' },
  });
  const opened = await flow.openVerificationLink(url.split('/').pop()!);
  if (opened.kind !== 'redirect') throw new Error(`unexpected ${opened.kind}`);
  const providerSessionId = [...mock.sessions.keys()][0]!;
  const hook = mock.complete(providerSessionId, scenario);
  return { verification, opened, providerSessionId, hook };
};

describe('KYC lifecycle with the Didit adapter (simulated Didit)', () => {
  it('approve: link -> hosted page -> signed webhook -> normalized result + evidence', async () => {
    const { verification, opened, providerSessionId, hook } = await start('approve');
    expect(opened.url).toBe(`${mock.baseUrl}/session/${mock.sessions.get(providerSessionId)!.session_token}`);
    expect(mock.sessions.get(providerSessionId)).toMatchObject({
      vendor_data: verification.id,
      callback: 'https://network.example.org/kyc/done',
      expected_details: { first_name: 'Jordan', last_name: 'Reyes' },
    });

    expect(await flow.handleWebhook(hook)).toMatchObject({ status: 'processed', changed: true });
    const view = (await flow.getVerification(verification.id))!;
    expect(view).toMatchObject({ externalReference: 'member-applicant-7', provider: 'didit', status: 'completed', outcome: 'passed' });
    expect(view.result!.checks.map((c) => `${c.check}:${c.outcome}`)).toEqual(['document:passed', 'liveness:passed', 'face_match:passed']);
    expect(await flow.getEvidenceHistory(verification.id)).toHaveLength(1);
  });

  it('decline: face mismatch is reported with provider findings', async () => {
    const { verification, hook } = await start('decline_face_match');
    await flow.handleWebhook(hook);
    const view = (await flow.getVerification(verification.id))!;
    expect(view.outcome).toBe('failed');
    expect(view.result!.checks.find((c) => c.check === 'face_match')!.findings[0]!.code).toBe('DIDIT_LOW_FACE_MATCH_SIMILARITY');
  });

  it('manual review, then a reviewer approves: two evidence records, the second supersedes the first', async () => {
    const { verification, providerSessionId, hook } = await start('review_liveness');
    await flow.handleWebhook(hook);
    expect((await flow.getVerification(verification.id))!.status).toBe('in_review');
    await flow.handleWebhook(mock.setStatus(providerSessionId, 'Approved'));
    const history = await flow.getEvidenceHistory(verification.id);
    expect(history.map((r) => r.result.outcome)).toEqual(['inconclusive', 'passed']);
    expect(history[1]!.supersedes).toBe(history[0]!.id);
    // The liveness check itself stayed "In Review"; the reviewer's session approval is kept, with a note.
    expect(history[1]!.result.findings.map((f) => `${f.code}:${f.severity}`)).toContain('REQUIRED_CHECK_RESOLVED_BY_REVIEW:info');
  });

  it('a workflow without liveness is not accepted as a full pass', async () => {
    const { verification, hook } = await start('approve_without_liveness');
    await flow.handleWebhook(hook);
    expect((await flow.getVerification(verification.id))!.outcome).toBe('failed');
  });

  it('duplicate delivery of the same signed webhook is ignored', async () => {
    const { verification, hook } = await start('approve');
    expect((await flow.handleWebhook(hook)).status).toBe('processed');
    expect(await flow.handleWebhook(hook)).toMatchObject({ status: 'duplicate' });
    expect(await flow.getEvidenceHistory(verification.id)).toHaveLength(1);
  });

  it('a forged webhook claiming approval is rejected', async () => {
    const { verification, providerSessionId } = await start('start');
    const forgedBody = JSON.stringify({ event_id: 'evil', session_id: providerSessionId, status: 'Approved', timestamp: Math.floor(Date.now() / 1000) });
    const res = await flow.handleWebhook({ rawBody: forgedBody, headers: { 'x-signature': mock.sign(forgedBody, 'guessed-secret') } });
    expect(res).toEqual({ status: 'rejected', reason: 'invalid_signature' });
    expect((await flow.getVerification(verification.id))!.outcome).toBe('pending');
  });

  it('a validly signed webhook cannot fake a result: the decision is re-fetched from the API', async () => {
    const { verification, providerSessionId } = await start('start');
    // Even a correctly signed body saying "Approved" only triggers a re-fetch; the API says "In Progress".
    const body = JSON.stringify({ event_id: 'e-x', session_id: providerSessionId, status: 'Approved', timestamp: Math.floor(Date.now() / 1000) });
    await flow.handleWebhook({ rawBody: body, headers: { 'x-signature': mock.sign(body) } });
    expect((await flow.getVerification(verification.id))!).toMatchObject({ status: 'in_progress', outcome: 'pending' });
  });

  it('abandoned sessions close the link', async () => {
    const created = await flow.createVerification({ externalReference: 'member-applicant-8' });
    const token = created.url.split('/').pop()!;
    await flow.openVerificationLink(token);
    const id = [...mock.sessions.keys()][0]!;
    await flow.handleWebhook(mock.complete(id, 'abandon'));
    expect(await flow.openVerificationLink(token)).toMatchObject({ kind: 'expired' });
  });
});
