# Sentinel

**A voluntary, open-source participant verification library for e-invoicing and other business networks.**

A business identifier can be genuine even when the person presenting it has no authority to enroll that business. Sentinel helps the organization enrolling participants:
- check **who the business is**,
- check **who authorized the enrollment**,
- check **what was consented to**,
- keep a **dated record of the evidence**, so a disputed registration can be investigated later.

Your application owns its participants and makes the final approval or rejection decision. Sentinel supplies reusable checks, normalized results and evidence records.

> Passing identity verification does **not** establish authority to act for a business. Sentinel checks the two separately.

DBNAlliance is the first intended use case. Network-specific rules live in optional profiles, so the library stays reusable by any network.

---

## 1. Business identity

Match the claimed business name and identifier against the evidence the reviewer examined, and get a dated record back.

```ts
import { assessBusinessIdentity, EvidenceRecorder } from '@blueolive/sentinel-core';

const result = assessBusinessIdentity({
  participant: { type: 'participant', id: 'participant_bluefin' },
  claimedName: 'Bluefin Hardware Supply LLC',
  identifier: { scheme: 'US:EIN', value: '12-3456789' },
  evidence: [{
    reference: { kind: 'document', ref: 'doc://bluefin/irs-ein-letter.pdf' },
    statedName: 'BLUEFIN HARDWARE SUPPLY, L.L.C.',
    statedIdentifier: { value: '12-3456789' },
  }],
  reviewer: { type: 'person', id: 'reviewer-7' },
});
// result.outcome: 'passed' | 'failed' | 'inconclusive'
// result.findings: NAME_MISMATCH, IDENTIFIER_INVALID, IDENTIFIER_MISMATCH, EVIDENCE_MISSING, ...
await new EvidenceRecorder(store).record(result.record);   // dated, append-only
```

**Identifiers.** Identifiers are normalized with the scheme always preserved (`US:EIN 12-3456789` → `US:EIN 123456789`). Generic validators cover US:EIN, GLN and DUNS, and unknown schemes are kept and flagged rather than guessed.

**DBNAlliance profile.** For DBNAlliance, `@blueolive/sentinel-profile-dbnalliance` enforces the full Appendix A scheme list and the representation rules of the *DBNAlliance Policy for Using Identifiers v1.2.1 (March 2024)*. See [docs/dbnalliance-identifier-policy.md](docs/dbnalliance-identifier-policy.md).

```ts
import { dbnaIdentifierProfile } from '@blueolive/sentinel-profile-dbnalliance';
assessBusinessIdentity({ ...input, identifierPolicy: dbnaIdentifierProfile });
```

## 2. Delegated authority

Record who authorized enrollment, which representative or agent may act, what the authorization covers, and where the evidence is held. Delegated enrollments without evidence are flagged.

```ts
import { assessDelegatedAuthority, AuthorityScopes } from '@blueolive/sentinel-core';

assessDelegatedAuthority({
  requiredScope: AuthorityScopes.ENROLL_PARTICIPANT,
  participantId: 'participant_bluefin',
  actorId: 'person_jordan_reyes',
  authorities,          // DelegatedAuthority records: grantor, grantee, basis, scope, validity, evidence
  actorIdentity,        // a passed identity check alone never satisfies this
});
// findings: AUTHORITY_NOT_RECORDED, AUTHORITY_EVIDENCE_MISSING, AUTHORITY_SCOPE_INSUFFICIENT,
//           AUTHORITY_REVOKED, AUTHORITY_NOT_VALID_AT_TIME, AUTHORITY_SELF_GRANTED, ...
```

## 3. Consent

`ConsentRecord` captures:
- who consented,
- for which purpose,
- under which policy text,
- how and when,
- any withdrawal,
- the evidence references.

Pass `requiredConsentPurpose` to `assessDelegatedAuthority` to flag `CONSENT_MISSING`, `CONSENT_WITHDRAWN` or `CONSENT_EVIDENCE_MISSING`.

## 4. Evidence and audit

Every check can be stored as a `VerificationRecord` with its method, evidence source references, reviewer, verification date and result.

Records are **append-only**:
- A correction is a new record that supersedes the old one, so the full history stays available for dispute investigation.
- Storage is pluggable: in-memory and MySQL/MariaDB stores ship. The MySQL store adds an integrity hash per record and optional database triggers that block edits.
- The models are published as **JSON Schema** (draft 2020-12) in [packages/core/schemas](packages/core/schemas).

## 5. Representative identity verification (KYC)

Verify the **person** acting for the business:
- ID document, liveness and face match,
- through the provider-agnostic `IKYC` interface,
- with a ready-made, framework-independent verification-link flow.

```ts
const kyc = new KycVerificationFlow({ provider: new DiditProvider({ /* sandbox key */ }), sessions, evidence, linkBaseUrl: 'https://app.example.com/verify' });
const { url } = await kyc.createVerification({ externalReference: 'applicant-1001' });   // send url to the person
// GET  /verify/:token  -> kyc.openVerificationLink(token)       -> redirect to the provider
// POST /webhooks/kyc   -> kyc.handleWebhook({ rawBody, headers }) (signature, replay and duplicate checks)
// later                -> kyc.getVerification(id)               -> normalized document / liveness / face-match result
```

**Didit is an example provider only.** It is not affiliated with or endorsed by this project; other providers plug in through the same interface. Run the flow locally without credentials, against a simulator: `npm run example:kyc`.

---

## Packages

| Package | Purpose |
|---|---|
| `@blueolive/sentinel-core` | Models and JSON Schema, business identity, identifiers, authority, consent, evidence, the `IKYC` interface and the verification-link flow. No framework, network or database dependency. |
| `@blueolive/sentinel-profile-dbnalliance` | Optional DBNAlliance identifier policy profile (Appendix A, v1.2.1). |
| `@blueolive/sentinel-provider-didit` | Didit adapter for `IKYC` (example provider), plus a simulator under `/testing`. |
| `@blueolive/sentinel-store-mysql` | MySQL/MariaDB storage for evidence records, sessions and webhook de-duplication. |

## Examples (fictional data)

| Command | Shows |
|---|---|
| `npm run example` | Business identifier, name match, identity vs. authority, and the evidence history for a fictional participant |
| `npm run example:kyc` | Representative KYC end to end over HTTP, against the Didit simulator |

More examples: [docs/integration.md](docs/integration.md).

## Documentation

- [Integration guide](docs/integration.md): installation, provider configuration, verification links, webhooks, results.
- [DBNAlliance identifier policy profile](docs/dbnalliance-identifier-policy.md): Appendix A coverage, rule mapping, items for review.
- [Participant Verification Baseline compliance](docs/compliance.md): requirement-by-requirement matrix.
- [Architecture](docs/architecture.md).
- [Contributing](CONTRIBUTING.md).

## Development

```bash
npm install
npm run typecheck
npm test            # add SENTINEL_TEST_MYSQL_URL=mysql://... to include the MySQL store tests
npm run build
npm run schemas     # regenerate JSON Schemas after changing models
```

Requires Node.js 20+. The CI workflow runs typecheck, tests (including MySQL 8) and build on Node 20 and 22. Locally verified on Node 20.18.3, 20.20.2 and 22.13 with MariaDB 10.4 and MySQL 8.0.40.

## Status

Pre-release (`0.1.0-alpha`).
- The Didit adapter was validated against the real Didit **sandbox** in December 2026: sessions, decisions, signed webhooks, duplicates, tampering and replays.
- Test fixtures keep the real response structure, but all their values are fictional.

## License

[Apache License 2.0](LICENSE). Copyright 2026 Blue Olive LLC. See [NOTICE](NOTICE) for third-party attributions.
