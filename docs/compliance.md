# Participant Verification Baseline: compliance matrix

This matrix maps each commitment in **"Participant Verification Baseline: A voluntary open-source library for e-invoicing"** (Blue Olive LLC, November 30, 2026) to its implementation and tests.

The project owner's technical brief is covered in section B.

Status values:
- **Met**: implemented and covered by automated tests.
- **Met (doc)**: delivered as documentation.
- **Needs confirmation**: depends on a human or external decision, listed in section C.

## A. Baseline proposal commitments

| # | Baseline says | Implementation | Tests | Status |
|---|---|---|---|---|
| A1 | **Participant identity and KYC:** "Guide reviewers through matching the business name and identifier to reliable evidence." | `assessBusinessIdentity()` checks the claimed name and identifier against each piece of evidence. Findings: `NAME_MISMATCH`, `IDENTIFIER_INVALID`, `IDENTIFIER_MISMATCH`, `EVIDENCE_MISSING`, `NAME_NOT_EVIDENCED`, `IDENTIFIER_NOT_EVIDENCED`. | `packages/core/test/business-identity.test.ts` | Met |
| A2 | "Record the method, source reference, reviewer, date and result." | The `VerificationRecord` returned in `assessBusinessIdentity().record` (kind `business_identity`) has `method`, `evidence[]` (ref + source), `reviewer`, `verifiedAt` and `result`. | `business-identity.test.ts`, `evidence.test.ts` | Met |
| A3 | **Delegated authority:** "Record who authorized enrollment, which agent may act, what the authorization covers and where the evidence is held." | `DelegatedAuthority`: `grantor`, `grantee` (a person or an organization/agent), `basis`, `scope[]`, validity, `evidence[]` references | `authority.test.ts`, `schemas.test.ts` | Met |
| A4 | "Flag a delegated enrollment when that evidence is missing." | `assessDelegatedAuthority()` → `AUTHORITY_EVIDENCE_MISSING` (critical); also `AUTHORITY_NOT_RECORDED`, `AUTHORITY_SCOPE_INSUFFICIENT`, `AUTHORITY_REVOKED`, `AUTHORITY_NOT_VALID_AT_TIME` | `authority.test.ts` | Met |
| A5 | Participants "provide instructions or express consent." | `ConsentRecord` (who, purpose, policy text, method, time, withdrawal, evidence); `CONSENT_MISSING`, `CONSENT_WITHDRAWN`, `CONSENT_EVIDENCE_MISSING` | `authority.test.ts` | Met |
| A6 | "A buyer's EIN can be genuine even when the person presenting it has no authority." | Identity and authority are separate checks: a passed identity result with no recorded authority → `failed` / `AUTHORITY_NOT_RECORDED` | `authority.test.ts` ("does not treat a passed identity check as authority") | Met |
| A7 | **Business identifiers:** "Check the scheme and normalize its value. … preserve the US:EIN scheme and remove the hyphen from the EIN itself." | The generic registry, plus `@blueolive/sentinel-profile-dbnalliance` implementing the Identifier Policy v1.2.1 §4.2, §4.3 and the full Appendix A (204 scheme ids) | `identifiers.test.ts`, `packages/profile-dbnalliance/test/profile.test.ts` | Met |
| A8 | "The dated record would also help reviewers trace a disputed registration or revisit an authorization when a representative changes." | Records are append-only: corrections supersede, never overwrite, and `listBySubject` returns the history. Authority supports `revokedAt` / `validUntil`, and a new grant is a new record. The MySQL store adds integrity hashes and optional no-update/no-delete triggers. | `evidence.test.ts`, `contracts.ts`, `mysql.test.ts` | Met |
| A9 | Deliver "the library, a JSON schema, fictional examples, tests and documentation in one pull request." | Library: 4 packages. JSON Schema: `packages/core/schemas` (CI checks drift). Examples: `examples/` and test fixtures, all fictional. Tests: `npm test`. Docs: `README.md`, `docs/`. | CI workflow | Met; the PR itself is not opened yet (C9) |
| A10 | "We have implemented a Didit adapter for identity checks." | `@blueolive/sentinel-provider-didit`, validated against the real Didit **sandbox** (sessions, decisions, real signed webhooks, duplicates, tampering, replay). It carries an example-provider disclaimer. | `didit.provider.test.ts`, `lifecycle.test.ts` (fictional fixtures that keep the real response structure) | Met (sandbox only; see C7) |
| A11 | "Developers could connect other verification providers through the same interface." | `IKYC` interface; a provider authoring guide in `docs/integration.md` §10 and `CONTRIBUTING.md` | `flow.test.ts` (fake provider) | Met |
| A12 | Publication request to DBNAlliance | — | — | Needs confirmation (C1) |

## B. Project owner brief (technical requirements and scope)

| # | Requirement | Implementation | Status |
|---|---|---|---|
| B1 | Open-source and developer-friendly | Apache-2.0 `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, typed API, examples | Met; license choice needs confirmation (C2) |
| B2 | Framework-independent core | `@blueolive/sentinel-core` depends only on `zod`; no web framework, database driver or network rules | Met |
| B3 | Provider-agnostic architecture | `IKYC`; Didit in its own package | Met |
| B4 | Configurable storage | `IEvidenceStore` / `IVerificationSessionStore`; in-memory and MySQL stores, both passing shared contract tests | Met |
| B5 | Standardized JSON Schema | Draft 2020-12 schemas generated from the models | Met; `$id` host is a placeholder (C5) |
| B6 | Fictional usage examples | All examples and fixtures are fictional. Real Didit responses are used only as structure templates. | Met |
| B7 | Automated tests | 140 tests; CI on Node 20 and 22, with MySQL 8 | Met; CI not yet run on GitHub (C6) |
| B8 | Integration documentation | `docs/integration.md`, `docs/dbnalliance-identifier-policy.md` | Met (doc) |
| B9 | Didit adapter as the initial implementation | See A10 | Met |
| B10 | Not a SaaS platform, central database, CRM, management system or admin portal; the consumer decides | Sentinel stores only verification state and evidence, refers to participants by the consumer's ids, and returns findings, not decisions. The example server is a demo, not a product. | Met |
| B11 | Identity verification alone does not establish delegated authority | See A6 | Met |
| B12 | Network-specific identifier rules not hardcoded in the core | DBNAlliance rules live in `@blueolive/sentinel-profile-dbnalliance` behind `IdentifierPolicyProfile`. The generic mode still supports unknown schemes. | Met |

## C. Items requiring human confirmation

| # | Item | Why |
|---|---|---|
| C1 | DBNAlliance's agreement to publish | The Baseline is a request; the decision is DBNAlliance's |
| C2 | License (Apache-2.0), copyright line "Copyright 2026 Blue Olive LLC", and whether to name individual authors | Legal and ownership decision. The NOTICE wording for the DBNAlliance Appendix A material should also be reviewed. |
| C3 | Registration Policy cross-check | The Baseline cites Registration Policy §§3.1, 4.1.2.2, 4.1.2.3, 4.2 and 5.1.1. That document was **not** reviewed here: rows A1–A5 follow the Baseline's own summary of it. |
| C4 | Appendix A anomalies | `CY:VAT` listed for Cambodia (KH); "ISO 3166-2 alpha 2" wording; letter case of values unspecified; the Excel version (`CCI-schemes-V1.2.1.xlsx`) not compared. See [dbnalliance-identifier-policy.md](dbnalliance-identifier-policy.md#items-for-human-review). |
| C5 | npm scope, repository URL, homepage, schema domain | Packages are named `@blueolive/sentinel-*` (names unpublished; ownership of the `blueolive` npm scope unconfirmed). The repository URL, homepage and permanent JSON Schema domain are not yet decided; schema `$id`s still use the `https://sentinel.example/schemas/...` placeholder. |
| C6 | CI | The workflow has not run on GitHub yet. Its steps were run locally: Node 22.13, 20.20.2 and 20.18.3, each with MariaDB 10.4 and/or MySQL 8.0.40, all passing. |
| C7 | Didit beyond sandbox | Validation covered the Didit **sandbox** only; live mode has not been tested. Production deployments need their own published Didit workflow and credentials. |
| C8 | Security reporting | `SECURITY.md` uses GitHub private vulnerability reporting. A repository admin must **enable** it in the repository settings. Optionally add another private contact. |
| C9 | Pull request scope | Whether the PR includes all four packages and the examples, or only core + profile + Didit adapter + docs, with the verification-link flow and MySQL store as optional extras |
| C10 | Repository history | The public repository starts from a single clean commit. Earlier private development history is not published and must stay private. |
| C11 | npm publication | Each package ships LICENSE, NOTICE and README, with license/author/keywords metadata. Still open: `repository` and `homepage` (see C5), and confirming ownership of the `blueolive` npm scope before the first publish. |

Not in the Baseline (so not counted above): the DKIM email-authenticity check discussed internally, and a bulk helper for the Mass Adoption API (the Baseline mentions bulk enrollment only as context).
