# Sentinel architecture

Sentinel is an open-source **participant verification library** for e-invoicing and other business networks. DBNAlliance is the first intended user, but nothing in the library is specific to it.

## Scope

Sentinel supplies **verification methods, evidence records and normalized results**.

The consuming application:
- owns its participants, people and documents,
- calls Sentinel to verify and to record evidence,
- makes the final approval or rejection decision.

Sentinel is **not** a SaaS platform, a central merchant database, a CRM, a merchant management system or an admin portal. It holds no participant registry of its own. It refers to people and participants only by the consumer's ids (`SubjectRef`).

## Identity is not authority

A person can pass identity verification and still have no right to enroll a business. Sentinel keeps these as separate checks:

| Question | Answered by | Never inferred from |
|---|---|---|
| Is this person who they claim to be? | Identity verification (`IKYC`) | — |
| May this person act for this participant, for this action? | Delegated authority (`assessDelegatedAuthority`) | A passed identity result |
| Did the participant agree to this purpose? | Consent records | Authority or identity |
| Is the business identifier well-formed, and does the name match the evidence? | Identifier and name checks | Identity |

`assessDelegatedAuthority` returns `failed` with `AUTHORITY_NOT_RECORDED` when no authority is recorded, **even if identity passed**.

## Packages

```
packages/
  core/                 framework-independent; depends only on zod
    src/schemas/        record models (single source for TS types and JSON Schema)
    src/kyc/            IKYC provider interface
    src/identifiers/    generic identifier schemes, registry, IdentifierPolicyProfile interface
    src/business/       business name comparison, assessBusinessIdentity
    src/authority/      delegated authority and consent assessment
    src/evidence/       IEvidenceStore, in-memory store, EvidenceRecorder
    src/flow/           KYC verification-link flow
    schemas/            published JSON Schema files (generated)
  profile-dbnalliance/  optional DBNAlliance identifier policy profile (Appendix A, v1.2.1)
  provider-didit/       Didit adapter for IKYC (example provider) + simulator
  store-mysql/          MySQL/MariaDB IEvidenceStore + IVerificationSessionStore
examples/               fictional usage examples
docs/                   architecture, integration, DBNAlliance profile, compliance matrix
```

Network-specific rules (such as a network's approved identifier schemes) never go in the core. They are `IdentifierPolicyProfile` implementations in their own packages, applied only when a consumer passes them in.

Each provider and each storage backend is its own package, so consumers install only what they use. The core has no web framework, database driver or provider SDK in it.

## Core capabilities

### 1. Identity and KYC verification
- `IKYC` is the provider interface: `createSession`, `getResult`, `verifyWebhook`, `parseWebhook`, `deleteSessionData`.
- Results are normalized into `IdentityVerificationResult`. Session status (`pending` … `completed`) is kept separate from outcome (`passed`, `failed`, `inconclusive`, `pending`). Results include document, liveness and face-match checks with findings.
- Only minimal extracted data is kept: name, date of birth, document type and country, and the last 4 digits of the document number. Images and video are never stored.
- **Didit is the initial provider and is an example/reference implementation, not an official or endorsed one.** The adapter source carries this disclaimer.

### 2. Delegated authority and consent
- `DelegatedAuthority` records who authorized the action (grantor), who is authorized (grantee: a representative or an agent organization), the basis (officer, power of attorney, agent agreement, …), the scope (`participant:enroll`, `documents:send`, …), the validity period, revocation, and evidence references.
- `ConsentRecord` records who consented, for which purpose, under which policy version, how, when, any withdrawal, and evidence references.
- `assessDelegatedAuthority` reports findings, including:
  - `AUTHORITY_NOT_RECORDED`, `AUTHORITY_SCOPE_INSUFFICIENT`, `AUTHORITY_NOT_VALID_AT_TIME`, `AUTHORITY_REVOKED`
  - `AUTHORITY_EVIDENCE_MISSING` (the "flag missing authorization evidence" requirement)
  - `AUTHORITY_SELF_GRANTED`
  - `ACTOR_IDENTITY_NOT_VERIFIED`, `ACTOR_IDENTITY_NOT_PASSED`
  - `CONSENT_MISSING`, `CONSENT_WITHDRAWN`, `CONSENT_EVIDENCE_MISSING`

### 3. Business identity and identifiers
- `BusinessIdentifier` always keeps the scheme: `{ scheme: 'US:EIN', value: '123456789', raw: '12-3456789' }`.
- `IdentifierSchemeRegistry` (generic mode) resolves scheme ids and aliases, normalizes, and validates. Unknown schemes stay **supported**: they are preserved (never guessed), not format-checked, and flagged `IDENTIFIER_SCHEME_UNKNOWN`. Consumers can register their own schemes.
- Built-in generic validators: `US:EIN` (format plus IRS prefix check), `GLN` (GS1 check digit), `DUNS` (format).
- `IdentifierPolicyProfile` applies a network's rules on top. `@blueolive/sentinel-profile-dbnalliance` implements the DBNAlliance Policy for Using Identifiers v1.2.1: Appendix A schemes only, case-insensitive scheme ids, alphanumeric-only values and the `scheme::value` form. See [dbnalliance-identifier-policy.md](dbnalliance-identifier-policy.md).
- `compareBusinessNames` compares a claimed name with the name on an evidence source. It ignores case, punctuation, `&`/`and`, and legal suffixes.
- `assessBusinessIdentity` combines name comparison, identifier validation (generic or a policy profile) and evidence availability. It returns findings (`NAME_MISMATCH`, `IDENTIFIER_INVALID`, `IDENTIFIER_MISMATCH`, `EVIDENCE_MISSING`, …) and a dated `business_identity` record.

### 4. Verification evidence and audit
- Every check can be stored as a `VerificationRecord` with: kind, subject, method, provider, evidence references, reviewer, verification date, result (outcome, findings, data) and recording time.
- Records are **append-only**. A correction is a new record that `supersedes` the old one. `listBySubject` returns the full history for dispute investigation, and `currentRecords` gives the latest view.
- Storage is pluggable through `IEvidenceStore`.

## Standardized JSON Schema
The zod models in `packages/core/src/schemas` are the single source. `npm run schemas` writes draft 2020-12 JSON Schemas to `packages/core/schemas/`, and a test fails if the files drift from the source.

Published schemas:
- `verification-record`
- `identity-verification-result`
- `delegated-authority`
- `consent-record`
- `business-identifier`

## Initial release vs optional extensions

| Feature | Initial release (v0.1) | Optional extension |
|---|---|---|
| Core models + JSON Schema | ✅ | |
| `IKYC` interface | ✅ | |
| Didit adapter (document, liveness, face match) | ✅ | |
| Delegated authority + consent records and assessment | ✅ | |
| Identifier registry: US:EIN, GLN, DUNS | ✅ | More schemes (e.g. VAT ids, LEI) |
| Business name comparison (document review) | ✅ | |
| Evidence records, history, `IEvidenceStore` | ✅ | |
| In-memory store | ✅ | |
| MySQL store | ✅ | PostgreSQL and other stores |
| Fictional examples, tests, integration docs | ✅ | |
| Automated business registry lookups (`IBusinessRegistry`) | | ✅ |
| Additional KYC providers | | ✅ |
| AML / sanctions screening | | ✅ |
| Email authenticity (DKIM/SPF/DMARC) against Business Email Compromise | | ✅ first extension |
| Reference HTTP server / NestJS module | | ✅ example only |
| Hosted consent / verification UI components | | ✅ |
| Signed or hash-chained evidence (tamper evidence) | | ✅ |

## KYC verification URL flow

`KycVerificationFlow` (in core) ties the pieces together and works with any provider, any store and any web framework:

1. `createVerification({ externalReference })`: creates a session and returns a one-time-shown, 256-bit, expiring link. Only its SHA-256 is stored.
2. `openVerificationLink(token)`: creates the provider session on first open (and reuses it afterwards), then returns a redirect.
3. `handleWebhook({ rawBody, headers })`: checks the signature and freshness, de-duplicates by event id, re-fetches the decision from the provider, enforces the required checks, stores the result, appends an evidence record that supersedes the previous one, and calls `onResult` (at-least-once).
4. `getVerification` / `listVerifications` / `getEvidenceHistory` / `refreshVerification` / `erasePersonalData`.

Sessions are mutable and use optimistic locking (`version`). Evidence records are immutable, and their ids are deterministic per session version, so retries and concurrent duplicate webhooks never create a second record.

## Phase 1 status

| Item | State |
|---|---|
| Core models, JSON Schema, identifiers, authority, evidence | Done, tested |
| KYC verification URL flow | Done, tested (unit + HTTP end-to-end) |
| Didit adapter | Done. Validated against the **real Didit sandbox** on 2026-12-01: sessions, decisions, normalization, real signed webhooks through a tunnel, duplicates, tampering, replay after 5 min. |
| MySQL store | Done, tested on MariaDB 10.4 and MySQL 8.0.40. |
| Integration guide + runnable examples | Done |
| License, contribution guide, CI, npm names | Pending (open decisions) |

## Phase 1 plan (initial release)

1. **Core**: models, JSON Schema, `IKYC`, identifiers, name comparison, authority and consent assessment, evidence recorder, in-memory store, tests, fictional example.
2. **`@blueolive/sentinel-provider-didit`**:
   - Implements `IKYC` with the Didit v3 API (`x-api-key`, `POST /v3/session/`, `GET /v3/session/{id}/decision/`, `DELETE /v3/session/{id}/delete/`).
   - Checks webhooks with HMAC-SHA256 over the raw body plus an `X-Timestamp` freshness window.
   - Maps Didit statuses to Sentinel statuses.
   - Uses the built-in `fetch`; no framework.
   - Carries the example-provider disclaimer in the adapter source.
   - Tests use recorded fixtures plus an optional sandbox run.
3. **`@blueolive/sentinel-store-mysql`**: an `IEvidenceStore` on `mysql2`. It ships a migration SQL file, uses an append-only table, and indexes `(subject_type, subject_id, kind)`.
4. **Docs**: an integration guide (identity flow, authority flow, webhook handling, storage choice, writing a provider, writing a store), and a provider authoring guide.
5. **Release prep**: license, contribution guide, CI (test, typecheck, schema drift), versioning.

## Open decisions
- License (e.g. Apache-2.0 or MIT).
- npm scope ownership: the packages are named `@blueolive/sentinel-*`; ownership of the `blueolive` npm scope must be confirmed before publishing.
- JSON Schema `$id` host. `sentinel.example` is a placeholder.
- Whether email authenticity (DKIM) ships in v0.1 or as the first extension.
