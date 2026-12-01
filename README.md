# Sentinel

An open-source, provider-agnostic **participant verification library** for e-invoicing and other business networks.

Sentinel gives your application reusable verification methods, normalized results and evidence records for:

1. **Identity (KYC)**: ID document, liveness and face match, through a pluggable `IKYC` provider interface. Didit is the first, example provider.
2. **Delegated authority and consent**: who authorized whom to act for a participant, in what scope, with what evidence. Missing evidence is flagged.
3. **Business identity**: identifier normalization and validation with the scheme preserved (`US:EIN 12-3456789` → `US:EIN 123456789`), and business name comparison.
4. **Evidence and audit**: append-only verification records with method, evidence source, reviewer, date and result, kept as history for dispute investigation.

Sentinel is a library, not a platform. Your application owns its participants and makes the final approval or rejection decision.

> Passing identity verification does **not** establish authority to act for a business. Sentinel checks the two separately.

## Quick start

```ts
import { normalizeIdentifier, assessDelegatedAuthority, AuthorityScopes } from '@sentinel/core';

normalizeIdentifier({ scheme: 'US:EIN', value: '12-3456789' });
// { identifier: { scheme: 'US:EIN', value: '123456789', raw: '12-3456789' }, valid: true, findings: [] }

assessDelegatedAuthority({
  requiredScope: AuthorityScopes.ENROLL_PARTICIPANT,
  participantId: 'participant_bluefin',
  actorId: 'person_jordan_reyes',
  authorities: [],          // nothing recorded
  actorIdentity: identity,  // even a passed identity result...
});
// ...gives { outcome: 'failed', findings: [{ code: 'AUTHORITY_NOT_RECORDED', ... }] }
```

See [examples/fictional-enrollment.ts](examples/fictional-enrollment.ts) for a full, fictional walkthrough.

## Development

```bash
npm install
npm test            # unit tests
npm run typecheck
npm run schemas     # regenerate JSON Schemas after changing models
npm run example     # run the fictional example
npm run build
```

Requires Node.js 20+.

### KYC verification links

```ts
const kyc = new KycVerificationFlow({ provider: new DiditProvider({...}), sessions, evidence, linkBaseUrl: 'https://app.example.com/verify' });
const { url } = await kyc.createVerification({ externalReference: 'applicant-1001' }); // send url to the person
// GET /verify/:token  -> kyc.openVerificationLink(token) -> redirect to the provider
// POST /webhooks/kyc  -> kyc.handleWebhook({ rawBody, headers })
// later               -> kyc.getVerification(id): normalized document / liveness / face-match result
```

Run it locally with no credentials (uses a Didit simulator): `npm run example:kyc`.

## Packages

| Package | Purpose |
|---|---|
| `@sentinel/core` | Models, JSON Schema, `IKYC`, KYC verification flow, identifiers, authority, evidence. No framework or database dependency. |
| `@sentinel/provider-didit` | Didit adapter (**example provider; not affiliated with or endorsed by Sentinel**), plus a simulator under `/testing`. |
| `@sentinel/store-mysql` | MySQL/MariaDB storage: append-only evidence with integrity hashes, sessions, webhook de-duplication. |

## Documentation

- [Integration guide](docs/integration.md): installation, provider configuration, sessions, links, webhooks, results, examples.
- [Architecture](docs/architecture.md): scope, packages, capabilities, initial release vs extensions.

## Status

Pre-release (`0.1.0-alpha`). The Didit adapter has been tested only against a simulator built from Didit's documentation. It has **not** yet been run against the real Didit sandbox; see `npm run example:didit-sandbox`.
