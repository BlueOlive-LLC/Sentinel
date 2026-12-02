/**
 * Scripted end-to-end demo over real HTTP, using the Didit SIMULATOR:
 * the consuming app creates a verification, the "end user" opens the link,
 * completes the simulated hosted flow, the simulator sends a signed webhook,
 * and the app reads the normalized result and evidence.
 *
 *   npm run example:kyc            (approve)
 *   npm run example:kyc -- decline_face_match
 */
import { DiditProvider } from '@blueolive/sentinel-provider-didit';
import { MockDidit, type MockScenario } from '@blueolive/sentinel-provider-didit/testing';
import { startKycServer } from './kyc-server.js';

const scenario = (process.argv[2] ?? 'approve') as MockScenario;
const cfg = { apiKey: 'sk_test_simulator', webhookSecret: 'whsec_simulator', workflowId: 'wf-simulator' };

const mock = new MockDidit(cfg);
await mock.listen(0);
const app = await startKycServer({ provider: new DiditProvider({ ...cfg, baseUrl: mock.baseUrl }) });
mock.webhookUrl = `${app.url}/webhooks/kyc`;

try {
  // 1. Consuming app creates a verification for its own reference.
  const created = await (
    await fetch(`${app.url}/api/verifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ externalReference: 'applicant-1001' }),
    })
  ).json();
  console.log('1. Created verification:', created);

  // 2. End user opens the link -> redirected to the provider's hosted page.
  const open = await fetch(created.url, { redirect: 'manual' });
  const hosted = open.headers.get('location')!;
  console.log(`2. Link -> HTTP ${open.status} redirect to ${hosted}`);
  console.log('   Hosted page:', (await (await fetch(hosted)).text()).match(/<h1>(.*?)<\/h1>/)?.[1]);

  // 3. End user finishes; the simulator POSTs a signed webhook to the app.
  const finish = await fetch(`${hosted}/complete?scenario=${scenario}`, { method: 'POST', redirect: 'manual' });
  console.log(`3. Completed "${scenario}" -> back to ${finish.headers.get('location')}`);
  console.log('   Webhook delivered:', mock.deliveries.map((d) => `HTTP ${d.status}`).join(', '));

  // 4. Consuming app reads the normalized result.
  const view = await (await fetch(`${app.url}/api/verifications/${created.id}`)).json();
  console.log('4. Result:', { status: view.status, outcome: view.outcome });
  for (const c of view.result?.checks ?? []) {
    console.log(`   - ${c.check}: ${c.outcome}${c.score !== undefined ? ` (score ${c.score})` : ''}${c.findings.length ? ` ${c.findings.map((f: { code: string }) => f.code).join(',')}` : ''}`);
  }
  console.log('   Evidence records:', view.evidence.map((r: { id: string; result: { outcome: string } }) => `${r.id}=${r.result.outcome}`));

  // 5. Re-delivery of the same webhook is ignored; reopening the link does not restart.
  const again = await mock.deliver(mock.deliveries[0]!.webhook);
  console.log(`5. Duplicate webhook -> HTTP ${again}:`, (await app.flow.getEvidenceHistory(created.id)).length, 'evidence record(s)');
  const reopen = await fetch(created.url, { redirect: 'manual' });
  console.log(`   Reopen link -> HTTP ${reopen.status} (${(await reopen.text()).match(/<h1>(.*?)<\/h1>/)?.[1]})`);
} finally {
  await app.close();
  await mock.close();
}
