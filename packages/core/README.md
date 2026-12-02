# @blueolive/sentinel-core

Core of **Sentinel**, an open-source participant verification library for e-invoicing and other business networks. Framework-, network- and database-independent; its only runtime dependency is `zod`.

```bash
npm install @blueolive/sentinel-core
```

## What it provides

- **Business identity:** `assessBusinessIdentity()` checks a claimed business name and identifier against the evidence a reviewer examined. It flags `NAME_MISMATCH`, `IDENTIFIER_INVALID`, `IDENTIFIER_MISMATCH` and `EVIDENCE_MISSING`, and returns a dated verification record.
- **Identifiers:** `normalizeIdentifier()` and `IdentifierSchemeRegistry` keep the scheme (`US:EIN 12-3456789` → `US:EIN 123456789`). Generic validators cover US:EIN, GLN and DUNS; unknown schemes are kept and flagged, never guessed. Network rules plug in through `IdentifierPolicyProfile` (see `@blueolive/sentinel-profile-dbnalliance`).
- **Delegated authority and consent:**
  - `DelegatedAuthority` and `ConsentRecord` record who authorized whom, the scope, and the evidence.
  - `assessDelegatedAuthority()` flags missing evidence, insufficient scope, revoked or expired authority, and missing consent.
  - A passed identity check never counts as authority.
- **Evidence and audit:**
  - `VerificationRecord`, `EvidenceRecorder` and the `IEvidenceStore` interface give append-only, dated records with method, evidence references, reviewer and result.
  - An in-memory store is included.
- **Representative identity (KYC):**
  - `IKYC`, a provider-neutral interface.
  - `KycVerificationFlow`: expiring verification links, signed-webhook handling with duplicate protection, normalized results.
- **JSON Schemas** (draft 2020-12) for the published models, under `schemas/`.

Sentinel reports outcomes and findings. The consuming application makes every approval or rejection decision.

```ts
import { assessBusinessIdentity } from '@blueolive/sentinel-core';

const result = assessBusinessIdentity({
  participant: { type: 'participant', id: 'participant_bluefin' },
  claimedName: 'Bluefin Hardware Supply LLC',
  identifier: { scheme: 'US:EIN', value: '12-3456789' },
  evidence: [{ reference: { kind: 'document', ref: 'doc://bluefin/ein-letter.pdf' }, statedName: 'Bluefin Hardware Supply, L.L.C.', statedIdentifier: { value: '12-3456789' } }],
  reviewer: { type: 'person', id: 'reviewer-7' },
});
```

(All names and identifiers above are fictional.)

## Related packages

- `@blueolive/sentinel-profile-dbnalliance`: DBNAlliance identifier policy profile.
- `@blueolive/sentinel-provider-didit`: Didit adapter for `IKYC` (example provider).
- `@blueolive/sentinel-store-mysql`: MySQL/MariaDB storage.

Full documentation lives in the `docs/` folder of the Sentinel source repository.

## License

Apache License 2.0. Copyright 2026 Blue Olive LLC. See `LICENSE` and `NOTICE`. Requires Node.js 20 or later.
