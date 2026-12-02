# Integration guide: KYC verification links

This guide shows how a consuming application adds identity verification (ID document, liveness, face match) with Sentinel. The flow is generic. It doesn't depend on any network, and your application keeps its own users and makes its own decisions.

```
Your app                       Sentinel (library, inside your app)           Provider (e.g. Didit)
────────                       ───────────────────────────────────           ─────────────────────
createVerification(ref) ─────▶ new session + secret link ──▶ url
send url to the person
person opens url ────────────▶ openVerificationLink(token) ──createSession──▶ hosted ID + selfie flow
                               ◀── redirect to hosted page ◀─────────────────┘
                                                                              person finishes
POST /webhooks/kyc ──────────▶ handleWebhook(raw, headers) ◀── signed webhook ┘
                               verify signature, de-duplicate,
                               re-fetch decision ──getResult─▶ decision API
                               normalize, store, evidence record
onResult(event) ◀───────────── notify
getVerification(id) ────────▶ normalized result
```

> **Didit is an example provider.** It is not affiliated with or endorsed by Sentinel. Any provider can be added by implementing `IKYC`.

## 1. Installation

```bash
npm install @blueolive/sentinel-core @blueolive/sentinel-provider-didit
npm install @blueolive/sentinel-store-mysql mysql2   # for MySQL/MariaDB storage
```

Requirements:
- Node.js 20 or later.
- The core has no web framework and no database dependency.
- `@blueolive/sentinel-core` and `@blueolive/sentinel-provider-didit` are not published yet. Until they are, use the workspace in this repository.

## 2. Provider configuration (Didit)

In the Didit console:
1. Create a **sandbox** application first. Its API keys start with `sk_test_`.
2. Create a **KYC workflow** with **ID verification, liveness and face match**, and note its workflow id.
3. Add a **webhook destination** pointing to `https://<your-app>/webhooks/kyc`, subscribed to session **status** events. Note the webhook secret.

```ts
import { DiditProvider } from '@blueolive/sentinel-provider-didit';

const provider = new DiditProvider({
  apiKey: process.env.DIDIT_API_KEY!,             // server-side only
  workflowId: process.env.DIDIT_WORKFLOW_ID!,
  webhookSecret: process.env.DIDIT_WEBHOOK_SECRET!, // or [newSecret, oldSecret] while rotating
  // baseUrl: 'https://verification.didit.me',    // default
  // webhookToleranceSeconds: 300,                 // default
});
```

Keep the API key and webhook secret in environment variables or a secrets manager. Never put them in the repository, and never use the console login password.

## 3. Storage

Pick one store for sessions and one for evidence. Both are interfaces (`IVerificationSessionStore`, `IEvidenceStore`), so you can write your own.

**In memory** (tests and prototypes; data is lost on restart):
```ts
import { InMemoryEvidenceStore, InMemoryVerificationSessionStore } from '@blueolive/sentinel-core';
const sessions = new InMemoryVerificationSessionStore();
const evidence = new InMemoryEvidenceStore();
```

**MySQL / MariaDB**:
```ts
import mysql from 'mysql2/promise';
import { migrate, installImmutabilityTriggers, MySqlEvidenceStore, MySqlVerificationSessionStore } from '@blueolive/sentinel-store-mysql';

const pool = mysql.createPool({ uri: process.env.DATABASE_URL });
await migrate(pool);                        // creates sentinel_* tables if missing; safe on every start
await installImmutabilityTriggers(pool);    // optional: DB-level block on UPDATE/DELETE of evidence
const sessions = new MySqlVerificationSessionStore(pool);
const evidence = new MySqlEvidenceStore(pool);
```

| Table | Contents |
|---|---|
| `sentinel_verification_sessions` | One row per verification. Mutable, with optimistic locking. Stores the **hash** of the link token, never the token. |
| `sentinel_evidence_records` | Append-only. Each row stores a SHA-256 of its JSON, which is checked on every read; `EvidenceIntegrityError` means the row was altered. |
| `sentinel_processed_events` | Webhook event ids already handled, for de-duplication. |

Use `{ tablePrefix: 'myapp_kyc_' }` to change the table names.

## 4. Create the flow

```ts
import { KycVerificationFlow } from '@blueolive/sentinel-core';

const kyc = new KycVerificationFlow({
  provider,
  sessions,
  evidence,
  linkBaseUrl: 'https://app.example.com/verify', // your public route; the token is appended
  linkTtlSeconds: 24 * 60 * 60,                   // default 24h
  requiredChecks: ['document', 'liveness', 'face_match'], // default
  onResult: async ({ verification, previousStatus, evidenceRecord }) => {
    // Update your own records. Must be idempotent: it is retried if it throws.
  },
});
```

## 5. Session creation

Use **your own** reference: an applicant id, a user id, an enrollment id, anything.

```ts
const { verification, url, expiresAt } = await kyc.createVerification({
  externalReference: 'applicant-1001',
  returnUrl: 'https://app.example.com/kyc/done',   // where the person lands afterwards
  expectedDetails: { firstName: 'Jordan', lastName: 'Reyes' }, // optional, compared with the document
  locale: 'en',
});
// Save verification.id next to applicant-1001. Send `url` to the person.
```

About the link:
- It contains 256 random bits and is only returned **once**. Sentinel stores just its SHA-256.
- It expires after `linkTtlSeconds`.
- The provider session is created only when the person first opens the link. Opening it again (a refresh, or another device) continues the same verification.
- After a result has been submitted, the link does not start a new verification. Call `createVerification` again for a retry.

## 6. Verification URL usage

Serve the link route in your app and act on the resolution:

```ts
app.get('/verify/:token', async (req, res) => {
  const r = await kyc.openVerificationLink(req.params.token);
  switch (r.kind) {
    case 'redirect':          return res.redirect(302, r.url);   // provider's hosted page
    case 'already_submitted': return res.send('Already submitted. You can close this page.');
    case 'expired':           return res.status(410).send('This link has expired.');
    case 'invalid':           return res.status(404).send('Invalid link.');
  }
});
```

## 7. Webhook integration

Pass the **exact raw request body**. The signature covers those exact bytes, so a parsed and re-serialized JSON body will fail verification.

```ts
// Express: use a raw body parser on this route only
app.post('/webhooks/kyc', express.raw({ type: '*/*' }), async (req, res) => {
  const result = await kyc.handleWebhook({ rawBody: req.body, headers: req.headers });
  res.status(result.status === 'rejected' ? 401 : 200).json(result);
});
```

```ts
// NestJS: bootstrap with NestFactory.create(AppModule, { rawBody: true })
@Post('webhooks/kyc')
async webhook(@Req() req: RawBodyRequest<Request>, @Res() res: Response) {
  const result = await this.kyc.handleWebhook({ rawBody: req.rawBody!, headers: req.headers });
  res.status(result.status === 'rejected' ? 401 : 200).json(result);
}
```

What `handleWebhook` does:
1. **Checks the signature.** For Didit this is HMAC-SHA256 of the raw body, compared in constant time; `X-Signature-Previous` is accepted during a secret rotation. It also rejects stale messages: the signed body `timestamp` (and `X-Timestamp`, when present) must be within 5 minutes. Failure returns `rejected`, which should become HTTP 401. A correctly signed event that is not a session status event (for example the console's "Send test event") returns `ignored` / `unsupported_event`, and should get a 2xx.
2. **De-duplicates** by provider event id. A repeat returns `duplicate`.
3. **Re-fetches the decision from the provider API.** The webhook is only a signal, so a validly signed but out-of-date or out-of-order webhook can't set a wrong result.
4. **Normalizes and stores the result**, appends an evidence record if the decision changed, and calls `onResult`.

Return 2xx for everything except `rejected`, so the provider stops retrying.

**No public URL in development?** Use a tunnel, or poll instead: `await kyc.refreshVerification(id)`.

## 8. Result retrieval

```ts
const v = await kyc.getVerification(verificationId);
// {
//   id, externalReference, provider,
//   status:  'created' | 'pending' | 'in_progress' | 'in_review' | 'completed'
//            | 'resubmission_required' | 'expired' | 'abandoned',
//   outcome: 'pending' | 'passed' | 'failed' | 'inconclusive',
//   result: {
//     checks: [{ check: 'document' | 'liveness' | 'face_match', outcome, score?, findings[] }],
//     person?: { firstName, lastName, dateOfBirth, documentType, documentCountry, documentNumberLast4 },
//     findings: [...]
//   },
//   evidenceRecordId, linkExpiresAt, createdAt, updatedAt
// }

await kyc.listVerifications('applicant-1001');   // all attempts, newest first
await kyc.getEvidenceHistory(verificationId);     // append-only history, for disputes
await kyc.erasePersonalData(verificationId);      // provider erasure + drop extracted details
```

How to read the result:
- `outcome: 'passed'` means the provider approved **and** every required check is present and not failed.
- If the provider approved but a required check is **missing** (a misconfigured workflow), Sentinel reports `failed` with `REQUIRED_CHECK_MISSING`.
- A check left "in review" while a human reviewer approved the session stays `passed`, with an info finding `REQUIRED_CHECK_RESOLVED_BY_REVIEW`.
- Sentinel never approves or rejects your participant. That decision is yours.
- **Identity is not authority.** A passed identity check does not mean the person may act for a business. Use `assessDelegatedAuthority` for that (see [architecture.md](architecture.md)).

**Privacy:**
- Evidence records hold only check outcomes and the provider session reference, never names, document numbers or images.
- The session's latest result holds minimal extracted data: name, date of birth, document type and country, and the last 4 digits of the document number. `erasePersonalData` removes it.

## 9. Working examples

| Command | What it shows |
|---|---|
| `npm run example:kyc` | Scripted end-to-end run over real HTTP against the **Didit simulator**: create, open link, hosted page, signed webhook, result, duplicate webhook, reopened link. Add `-- decline_face_match` for a decline. |
| `npm run example:kyc-server` | The example app as a server ([examples/kyc-server.ts](../examples/kyc-server.ts)). Uses the simulator unless `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID` and `DIDIT_WEBHOOK_SECRET` are set; uses MySQL if `SENTINEL_MYSQL_URL` is set. Open the returned link in a browser to click through the simulated hosted page. |
| `WEBHOOK_PORT=4001 npm run example:kyc-server` | Adds a second listener that serves **only** `POST /webhooks/kyc`. Tunnel that port (e.g. `ngrok http 4001`) so the API and verification links stay local. `WEBHOOK_CAPTURE_DIR=<dir>` saves each raw delivery so it can be replayed. |
| `npm run example:didit-sandbox-flow` | The full Sentinel flow against the **real Didit sandbox**, using polling (no public URL needed). |
| `npm run example:didit-sandbox` | Checks the adapter against the **real Didit sandbox** (needs `DIDIT_API_KEY=sk_test_...` and `DIDIT_WORKFLOW_ID`). `-- --wait` lets you finish the hosted flow and checks the normalized result. |
| `npm run example` | The participant example: identifiers, name match, identity vs. authority. |

The simulator (`@blueolive/sentinel-provider-didit/testing`) is built from Didit's public documentation. Passing against it does **not** prove compatibility with the real service; run the sandbox check for that.

## 10. Adding another provider

Implement `IKYC` from `@blueolive/sentinel-core`:

| Method | What it must do |
|---|---|
| `createSession` | Return the hosted URL and the provider session id. Pass `referenceId` to the provider so webhooks can be matched. |
| `getResult` | Fetch the decision and normalize it to `IdentityVerificationResult`. |
| `verifyWebhook` | Authenticate the raw request, including replay protection. Never throw. |
| `parseWebhook` | Return a stable event id, the provider session id and the status. |
| `deleteSessionData` | Ask the provider to erase the session's data. |

Run the flow tests in `packages/core/test/flow.test.ts` against your adapter's behaviour, and add a provider simulator like `MockDidit` for offline tests.

## Testing

```bash
npm test                                                            # everything except MySQL
SENTINEL_TEST_MYSQL_URL=mysql://root@127.0.0.1:3306/sentinel_test npm test   # include MySQL
```

The MySQL tests create the database if needed, use a unique table prefix per run, and drop their tables afterwards.
