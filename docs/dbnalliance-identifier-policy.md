# DBNAlliance identifier policy profile

`@blueolive/sentinel-profile-dbnalliance` implements the business identifier rules of:

> **DBNAlliance, Policy for Using Identifiers, Version 1.2.1, March 2024**
> © 2024 Digital Business Networks Alliance, Inc.
> https://dbnalliance.org/wp-content/uploads/2020/07/Policy-for-Using-Identifiers-DBNAlliance.pdf

The rules apply **only when a consumer chooses this profile**. Sentinel's core stays generic. Sentinel is not affiliated with or endorsed by DBNAlliance. The scheme list is republished with attribution, as section 3.4 of the policy permits.

## Generic mode vs. DBNAlliance profile

| Behavior | Generic mode (`normalizeIdentifier`) | DBNAlliance profile (`dbnaIdentifierProfile.evaluate`) |
|---|---|---|
| Which schemes are accepted | Any. Unknown schemes are kept as given, with an `IDENTIFIER_SCHEME_UNKNOWN` warning ("format not checked"). | Only the scheme ids in Appendix A. Anything else gets `DBNA_SCHEME_UNSUPPORTED` (critical). |
| Scheme matching | Registered ids and aliases (e.g. `EIN`, `GS1:GLN`) | Appendix A ids only, **case-insensitive** (§4.2). Aliases are not accepted. |
| Scheme output | The registered id | The Appendix A spelling (e.g. `us:ein` → `US:EIN`) |
| Value representation | Per-scheme normalization (e.g. EIN digits only); unknown schemes are only trimmed | **Alphanumeric only** (§4.2): every character outside 0–9 / A–Z / a–z is removed |
| Format checks (EIN length and prefix, GLN check digit, DUNS length) | Yes | Yes, reported with their generic codes, but **not** counted as policy non-conformance. `checkFormats: false` turns them off. |

```ts
import { dbnaIdentifierProfile } from '@blueolive/sentinel-profile-dbnalliance';

dbnaIdentifierProfile.evaluate({ scheme: 'us:ein', value: '12-3456789' });
// { supported: true, conforms: true, valid: true,
//   identifier: { scheme: 'US:EIN', value: '123456789', raw: '12-3456789' },
//   findings: [{ code: 'DBNA_NON_ALPHANUMERIC_REMOVED', severity: 'info', ... }],
//   scheme: { schemeId: 'US:EIN', global: false, countries: ['US'], rows: [...] } }

dbnaIdentifierProfile.evaluate({ scheme: 'EIN', value: '12-3456789' });
// conforms: false, findings: [DBNA_SCHEME_REMOVED: "use 'US:EIN'"]
```

Result fields:
- `supported`: the scheme is in Appendix A.
- `conforms`: no critical **policy** findings.
- `valid`: `conforms` and no critical generic format findings.

## How each policy rule is implemented

| Policy | Rule | Implementation |
|---|---|---|
| §4.2 | Business Identifiers MUST belong to a scheme in Appendix A | `DBNA_SCHEME_UNSUPPORTED` (critical) otherwise |
| §4.2 | The Scheme Identifier MUST be used together with the identifier | The result always carries `scheme` with `value`; the input scheme is never dropped |
| §4.2 | Country-linked schemes are prefixed with the country's alpha-2 code; global schemes have no prefix | Enforced by accepting only Appendix A ids. `scheme.global` and `scheme.countries` are exposed. A test checks every prefix against the ISO 3166 column. |
| §4.2 | Scheme identifiers MUST be treated as case insensitive | Lookup ignores case; output uses the Appendix A spelling |
| §4.2 | Identifiers MUST be represented with alphanumeric characters only; others MUST be removed | `toDbnaValue()`; `DBNA_NON_ALPHANUMERIC_REMOVED` (info) when something was removed; `DBNA_VALUE_EMPTY` (critical) when nothing remains |
| §4.3 | Single-string form SHOULD be `{identifier scheme}::{participant ID}` (e.g. `GLN::1234567890123`) | `toCombinedForm()`, `parseCombinedForm()` (splits at the first `::`, so `US:EIN::123456789` works), `evaluateCombined()` |
| App. A, p. 14 | The old schemes EIN, SSN, CBN, RFC were removed in favor of US:EIN, US:SSN, CA:CBN, MX:RFC | `DBNA_SCHEME_REMOVED` (critical), naming the replacement |
| App. A, p. 14 | No schemes are listed for countries under US sanctions | The `DBNA_SCHEME_UNSUPPORTED` message says so for those country prefixes (`DBNA_COUNTRIES_WITHOUT_SCHEMES`) |

§4.3's CCTS `schemeID` attribute examples (XHE, SMP) are document-format concerns, so they are out of scope for Sentinel. The `identifier.scheme` / `identifier.value` pair maps onto them directly.

## Appendix A data

[packages/profile-dbnalliance/src/appendix-a.ts](../packages/profile-dbnalliance/src/appendix-a.ts) holds every row of Appendix A (pages 14–19) **verbatim and in document order**:
- 205 rows, 204 unique scheme ids
- 3 global schemes (`DUNS`, `GLN`, `LEI`)
- 173 countries

The rows were extracted from the PDF's text and cross-checked against its table extraction; both gave the same 204 ids. Tests pin the per-page row counts.

### Sentinel's previously supported schemes

| Sentinel scheme | In Appendix A? | Notes |
|---|---|---|
| `US:EIN` | ✅ Yes, `US:EIN` (United States) | Exact match. The generic aliases `EIN`, `US-EIN` and `USEIN` are **not** accepted by the profile; `EIN` is explicitly a removed scheme. |
| `GLN` | ✅ Yes, global | Exact match. The generic alias `GS1:GLN` is not accepted by the profile. |
| `DUNS` | ✅ Yes, global | Exact match. The generic alias `D-U-N-S` is not accepted by the profile. |

## Items for human review

These are apparent errors or open questions in the official source. They have been **kept as published**, not corrected.

1. **Duplicate `CY:VAT` / Cambodia (Appendix A, p. 17).**
   - `CY:VAT` appears twice: for Cyprus (`CY`), and again for Cambodia, whose ISO 3166 column is `KH`.
   - The Cambodia row breaks the prefix rule of §4.2, and Cambodia has no `KH:`-prefixed scheme.
   - The profile accepts `CY:VAT` (it is listed) and adds a `DBNA_APPENDIX_A_ANOMALY` warning; `scheme.countries` is `['CY', 'KH']`.
   - **To confirm with DBNAlliance:** the intended Cambodia scheme id.
2. **"ISO 3166-2 alpha 2" (§4.2 and Appendix A intro).**
   - Country alpha-2 codes are defined in ISO 3166-**1**; ISO 3166-2 defines subdivision codes.
   - The data matches ISO 3166-1 alpha-2, so this looks like a wording slip.
   - No code impact.
3. **Letter case of identifier values.**
   - §4.2 says scheme ids are case-insensitive, and that values use "the numbers 0 to 9 as well as the characters 'a' to 'z'". It does not say whether uppercase letters are allowed, or whether values are case-sensitive (relevant to schemes with letters, e.g. VAT numbers, LEI, CN:USCC).
   - The profile **preserves case**; it neither lowercases nor uppercases values.
   - **To confirm:** the expected case.
4. **Excel version of the list.**
   - Appendix A notes that the list is also published as `CCI-schemes-V1.2.1.xlsx`. That file was **not** compared; the PDF is the source used.
5. **No per-scheme value formats.**
   - Appendix A defines scheme ids, not value formats.
   - Sentinel's EIN, GLN and DUNS format checks are generic helpers, not DBNAlliance requirements, which is why they don't affect `conforms`.

## Updating to a new policy version

1. Replace `appendix-a.ts` with rows extracted from the new version.
2. Update `DBNA_IDENTIFIER_POLICY`, `DBNA_REMOVED_SCHEMES`, `DBNA_COUNTRIES_WITHOUT_SCHEMES` and `APPENDIX_A_ANOMALIES`.
3. Update the row-count tests.
4. Re-check every item in "Items for human review".
