/**
 * Checks the Didit adapter against the REAL Didit sandbox. This is the only
 * check in the repo that proves real-API compatibility; everything else runs
 * against the simulator.
 *
 *   DIDIT_API_KEY=sk_test_...  DIDIT_WORKFLOW_ID=...  npm run example:didit-sandbox
 *   ... -- --wait      also poll until you finish the hosted flow (up to 10 min)
 *   ... -- --cleanup   delete the session data afterwards
 *
 * Get the sandbox key from the Didit console (sandbox application > API keys).
 * Never use the console login password here. Live keys (sk_live_) are refused
 * unless DIDIT_ALLOW_LIVE=1, because live sessions cost credits.
 */
import { loadDotEnv } from './load-env.js';
import { DiditApiError, DiditProvider } from '@blueolive/sentinel-provider-didit';

loadDotEnv();
const { DIDIT_API_KEY: apiKey, DIDIT_WORKFLOW_ID: workflowId, DIDIT_WEBHOOK_SECRET, DIDIT_ALLOW_LIVE } = process.env;
const wait = process.argv.includes('--wait');
const cleanup = process.argv.includes('--cleanup');

if (!apiKey || !workflowId) {
  console.error('Set DIDIT_API_KEY (sandbox, sk_test_...) and DIDIT_WORKFLOW_ID.');
  process.exit(2);
}
if (!apiKey.startsWith('sk_test_') && DIDIT_ALLOW_LIVE !== '1') {
  console.error('Refusing a non-sandbox key. Use a sk_test_ key, or set DIDIT_ALLOW_LIVE=1 deliberately.');
  process.exit(2);
}

const didit = new DiditProvider({ apiKey, workflowId, webhookSecret: DIDIT_WEBHOOK_SECRET || 'not-used-by-this-check' });
const step = (n: number, text: string) => console.log(`\n[${n}] ${text}`);

try {
  step(1, 'Create session (POST /v3/session/)');
  const session = await didit.createSession({ referenceId: `sentinel-sandbox-check-${Date.now()}`, locale: 'en' });
  console.log('    OK', { providerSessionId: session.providerSessionId, status: session.status, url: session.url, expiresAt: session.expiresAt });

  step(2, 'Fetch decision (GET /v3/session/{id}/decision/) and normalize');
  const first = await didit.getResult(session.providerSessionId);
  console.log('    OK', { status: first.status, outcome: first.outcome, checks: first.checks.length });
  if (first.status !== 'pending' && first.status !== 'in_progress') {
    console.warn('    UNEXPECTED: a new session should be pending/in_progress. Check the status mapping.');
  }

  if (wait) {
    step(3, `Open this URL and finish the sandbox flow:\n    ${session.url}`);
    const deadline = Date.now() + 10 * 60_000;
    let result = first;
    while (Date.now() < deadline && ['pending', 'in_progress'].includes(result.status)) {
      await new Promise((r) => setTimeout(r, 5000));
      result = await didit.getResult(session.providerSessionId);
      process.stdout.write(`    ${result.status}\r`);
    }
    console.log('\n    Final normalized result:');
    console.log(JSON.stringify(result, null, 2));
    for (const name of ['document', 'liveness', 'face_match'] as const) {
      if (!result.checks.some((c) => c.check === name)) {
        console.warn(`    MISSING '${name}' in the normalized result: the workflow lacks it, or the decision field names differ from the docs.`);
      }
    }
  } else {
    console.log('\n    (Run with --wait to complete the hosted flow and check result normalization.)');
  }

  if (cleanup) {
    step(4, 'Delete session data (DELETE /v3/session/{id}/delete/)');
    await didit.deleteSessionData(session.providerSessionId);
    console.log('    OK');
  }
  console.log('\nSandbox check finished. Webhook signatures are not covered here: point a Didit webhook at');
  console.log('examples/kyc-server.ts (through a public tunnel) to verify them against real deliveries.');
} catch (err) {
  if (err instanceof DiditApiError) {
    console.error(`\nDidit API error HTTP ${err.status}:`, JSON.stringify(err.body));
  } else {
    console.error('\nFailed:', err);
  }
  process.exit(1);
}
