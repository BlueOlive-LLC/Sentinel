// End-to-end over real HTTP: example app server + Didit adapter + Didit simulator.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';
import { MockDidit } from '@blueolive/sentinel-provider-didit/testing';
import { startKycServer, type RunningKycServer } from './kyc-server.js';

const cfg = { apiKey: 'sk_test_simulator', webhookSecret: 'whsec_simulator', workflowId: 'wf-simulator' };
let mock: MockDidit;
let app: RunningKycServer;
const results: string[] = [];

beforeAll(async () => {
  mock = new MockDidit(cfg);
  await mock.listen(0);
  app = await startKycServer({
    provider: new DiditProvider({ ...cfg, baseUrl: mock.baseUrl }),
    onResult: (e) => {
      results.push(`${e.verification.externalReference}:${e.verification.status}`);
    },
  });
  mock.webhookUrl = `${app.url}/webhooks/kyc`;
});

afterAll(async () => {
  await app?.close();
  await mock?.close();
});

const create = async (externalReference: string) =>
  (await fetch(`${app.url}/api/verifications`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ externalReference }),
  }).then((r) => r.json())) as { id: string; url: string; expiresAt: string };

describe('HTTP end-to-end (simulated Didit)', () => {
  it('create -> open link -> hosted page -> signed webhook -> result', async () => {
    const created = await create('http-applicant-1');
    expect(created.url.startsWith(`${app.url}/verify/`)).toBe(true);

    const open = await fetch(created.url, { redirect: 'manual' });
    expect(open.status).toBe(302);
    const hosted = open.headers.get('location')!;
    expect(hosted.startsWith(`${mock.baseUrl}/session/`)).toBe(true);
    expect((await fetch(hosted)).status).toBe(200);

    const done = await fetch(`${hosted}/complete?scenario=approve`, { method: 'POST', redirect: 'manual' });
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toMatch(new RegExp(`^${app.url}/kyc/done\\?verificationSessionId=`));
    expect(mock.deliveries.at(-1)!.status).toBe(200);

    const view = await fetch(`${app.url}/api/verifications/${created.id}`).then((r) => r.json());
    expect(view).toMatchObject({ externalReference: 'http-applicant-1', status: 'completed', outcome: 'passed' });
    expect(view.evidence).toHaveLength(1);
    expect(results).toContain('http-applicant-1:completed');

    const list = await fetch(`${app.url}/api/verifications?externalReference=http-applicant-1`).then((r) => r.json());
    expect(list.map((v: { id: string }) => v.id)).toEqual([created.id]);
  });

  it('duplicate webhook delivery over HTTP is acknowledged but not re-applied', async () => {
    const created = await create('http-applicant-2');
    const hosted = (await fetch(created.url, { redirect: 'manual' })).headers.get('location')!;
    await fetch(`${hosted}/complete?scenario=decline_face_match`, { method: 'POST', redirect: 'manual' });
    const hook = mock.deliveries.at(-1)!.webhook;
    const res = await fetch(`${app.url}/webhooks/kyc`, { method: 'POST', headers: hook.headers, body: hook.rawBody });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'duplicate' });
    expect(await app.flow.getEvidenceHistory(created.id)).toHaveLength(1);
  });

  it('forged webhooks get 401', async () => {
    const body = JSON.stringify({ event_id: 'x', session_id: 'y', status: 'Approved', timestamp: Math.floor(Date.now() / 1000) });
    const res = await fetch(`${app.url}/webhooks/kyc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': mock.sign(body, 'wrong') },
      body,
    });
    expect(res.status).toBe(401);
  });

  it('invalid links get 404; submitted links do not restart', async () => {
    expect((await fetch(`${app.url}/verify/${'A'.repeat(43)}`)).status).toBe(404);
    const created = await create('http-applicant-3');
    const hosted = (await fetch(created.url, { redirect: 'manual' })).headers.get('location')!;
    await fetch(`${hosted}/complete?scenario=approve`, { method: 'POST', redirect: 'manual' });
    const again = await fetch(created.url, { redirect: 'manual' });
    expect(again.status).toBe(200);
    expect(await again.text()).toContain('Already submitted');
  });

  it('the webhook-only listener serves POST /webhooks/kyc and nothing else', async () => {
    const isolated = await startKycServer({ provider: new DiditProvider({ ...cfg, baseUrl: mock.baseUrl }), webhookPort: 0 });
    try {
      const hookUrl = isolated.webhookUrl!;
      const base = hookUrl.replace('/webhooks/kyc', '');
      expect((await fetch(`${base}/api/verifications`, { method: 'POST', body: '{"externalReference":"x"}' })).status).toBe(404);
      expect((await fetch(`${base}/api/verifications/anything`)).status).toBe(404);
      expect((await fetch(`${base}/verify/${'A'.repeat(43)}`)).status).toBe(404);
      expect((await fetch(hookUrl)).status).toBe(404); // GET not allowed
      const body = JSON.stringify({ event_id: 'w1', session_id: 'unknown', status: 'Approved', timestamp: Math.floor(Date.now() / 1000) });
      const signed = await fetch(hookUrl, { method: 'POST', headers: { 'x-signature': mock.sign(body) }, body });
      expect(signed.status).toBe(200);
      expect(await signed.json()).toMatchObject({ status: 'ignored', reason: 'unknown_session' });
      const forged = await fetch(hookUrl, { method: 'POST', headers: { 'x-signature': mock.sign(body, 'nope') }, body });
      expect(forged.status).toBe(401);
    } finally {
      await isolated.close();
    }
  });

  it('validates input', async () => {
    const res = await fetch(`${app.url}/api/verifications`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(400);
  });
});
