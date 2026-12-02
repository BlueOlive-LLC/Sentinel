# @blueolive/sentinel-profile-dbnalliance

Optional **DBNAlliance identifier policy profile** for Sentinel. It implements the business identifier rules of the *DBNAlliance Policy for Using Identifiers, Version 1.2.1 (March 2024)*:
- Appendix A schemes only: all 204 scheme ids, 3 of them global.
- Case-insensitive scheme ids.
- Alphanumeric-only identifier values (§4.2).
- The `{identifier scheme}::{participant ID}` single-string form (§4.3).

```bash
npm install @blueolive/sentinel-core @blueolive/sentinel-profile-dbnalliance
```

```ts
import { dbnaIdentifierProfile } from '@blueolive/sentinel-profile-dbnalliance';

dbnaIdentifierProfile.evaluate({ scheme: 'us:ein', value: '12-3456789' });
// { supported: true, conforms: true, valid: true,
//   identifier: { scheme: 'US:EIN', value: '123456789', raw: '12-3456789' }, ... }

dbnaIdentifierProfile.evaluate({ scheme: 'EIN', value: '12-3456789' });
// conforms: false. DBNA_SCHEME_REMOVED: use 'US:EIN'
```

Use it with `assessBusinessIdentity({ ..., identifierPolicy: dbnaIdentifierProfile })` from `@blueolive/sentinel-core`.

## Items flagged for review

The Appendix A data is kept exactly as published. Apparent issues are flagged, not corrected:
- `CY:VAT` is also listed for Cambodia (KH).
- The policy says "ISO 3166-2 alpha 2" where country codes are ISO 3166-1.
- The policy does not say whether letter case in identifier values is significant; this profile preserves case.

## Attribution

The scheme list comes from DBNAlliance, *Policy for Using Identifiers* v1.2.1, © 2024 Digital Business Networks Alliance, Inc. It is republished with attribution as permitted by section 3.4 of that policy. This does not suggest that DBNAlliance sponsors, endorses or recommends this package or Blue Olive LLC.

## License

Apache License 2.0. Copyright 2026 Blue Olive LLC. See `LICENSE` and `NOTICE`. Requires `@blueolive/sentinel-core` (peer dependency) and Node.js 20 or later.
