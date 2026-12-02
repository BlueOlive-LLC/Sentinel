/**
 * Full Sentinel KYC flow against the REAL Didit sandbox, using polling
 * (refreshVerification) instead of webhooks, so no public URL is needed.
 *
 *   npm run example:didit-sandbox-flow
 *   npm run example:didit-sandbox-flow -- SANDBOX_FACE_LOW_MATCH   (sandbox magic first name)
 *
 * It prints a Didit hosted URL: open it and finish the sandbox flow. The
 * script waits up to 15 minutes, then prints the normalized result and the
 * evidence history, and saves Didit's raw decision JSON (for comparison with
 * the normalization) to the path in DIDIT_RAW_OUT, if set.
 */
import { loadDotEnv } from './load-env.js';
import { writeFileSync } from 'node:fs';
import { InMemoryEvidenceStore, InMemoryVerificationSessionStore, KycVerificationFlow } from '@blueolive/sentinel-core';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';

loadDotEnv();
const { DIDIT_API_KEY: apiKey, DIDIT_WORKFLOW_ID: workflowId, DIDIT_RAW_OUT } = process.env;
if (!apiKey?.startsWith('sk_test_') || !workflowId) {
  console.error('Set DIDIT_API_KEY (sk_test_...) and DIDIT_WORKFLOW_ID (in .env).');
  process.exit(2);
}
const magicFirstName = process.argv[2];

const provider = new DiditProvider({ apiKey, workflowId, webhookSecret: 'not-used-polling-only' });
const sessions = new InMemoryVerificationSessionStore();
const flow = new KycVerificationFlow({
  provider,
  sessions,
  evidence: new InMemoryEvidenceStore(),
  linkBaseUrl: 'https://app.example.com/verify', // not served; we resolve the link in-process
  onResult: ({ verification, previousStatus }) => console.log(`  [onResult] ${previousStatus} -> ${verification.status} / ${verification.outcome}`),
});

const created = await flow.createVerification({
  externalReference: `sandbox-applicant-${Date.now()}`,
  ...(magicFirstName && { expectedDetails: { firstName: magicFirstName } }),
});
console.log('1. Sentinel verification:', created.verification.id);

const opened = await flow.openVerificationLink(created.url.split('/').pop()!);
if (opened.kind !== 'redirect') throw new Error(`Unexpected link resolution: ${opened.kind}`);
console.log(`2. Real Didit session created. Open and finish it (sandbox):\n\n   ${opened.url}\n`);

const deadline = Date.now() + 15 * 60_000;
let view = (await flow.getVerification(created.verification.id))!;
while (Date.now() < deadline && ['created', 'pending', 'in_progress'].includes(view.status)) {
  await new Promise((r) => setTimeout(r, 5000));
  await flow.refreshVerification(created.verification.id);
  view = (await flow.getVerification(created.verification.id))!;
}

console.log('3. Normalized result:');
console.log(JSON.stringify({ status: view.status, outcome: view.outcome, result: view.result }, null, 2));
console.log('4. Evidence history:', (await flow.getEvidenceHistory(view.id)).map((r) => `${r.id}=${r.result.outcome}`));

const providerSessionId = (await sessions.get(view.id))!.providerSessionId!;
if (DIDIT_RAW_OUT) {
  const raw = await fetch(`https://verification.didit.me/v3/session/${providerSessionId}/decision/`, {
    headers: { 'x-api-key': apiKey },
  }).then((r) => r.json());
  writeFileSync(DIDIT_RAW_OUT, JSON.stringify(raw, null, 2));
  console.log(`5. Raw Didit decision saved to ${DIDIT_RAW_OUT}`);
}
for (const name of ['document', 'liveness', 'face_match'] as const) {
  if (!view.result?.checks.some((c) => c.check === name)) console.warn(`   MISSING '${name}' in the normalized result`);
}
