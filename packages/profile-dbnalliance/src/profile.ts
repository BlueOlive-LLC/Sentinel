/**
 * DBNAlliance identifier policy profile.
 *
 * Implements DBNAlliance "Policy for Using Identifiers" v1.2.1 (March 2024),
 * sections 4.2, 4.3 and Appendix A, as an IdentifierPolicyProfile. It is an
 * optional profile on top of Sentinel's generic identifier registry; nothing
 * here applies unless a consumer chooses this profile.
 *
 * Sentinel is not affiliated with or endorsed by DBNAlliance.
 */
import {
  defaultIdentifierRegistry,
  type Finding,
  type IdentifierPolicyProfile,
  type IdentifierPolicyResult,
  type IdentifierSchemeRegistry,
} from '@blueolive/sentinel-core';
import { APPENDIX_A_ROWS, type AppendixARow } from './appendix-a.js';

export const DBNA_IDENTIFIER_POLICY = {
  title: 'Policy for Using Identifiers',
  version: '1.2.1',
  date: 'March 2024',
  publisher: 'Digital Business Networks Alliance, Inc.',
  url: 'https://dbnalliance.org/wp-content/uploads/2020/07/Policy-for-Using-Identifiers-DBNAlliance.pdf',
} as const;

/**
 * Appendix A, p. 14: "The existing DBNA schemes (EIN, SSN, CBN, RFC) have been
 * removed, because they now have 'twins' that have country code prefixes."
 */
export const DBNA_REMOVED_SCHEMES: Readonly<Record<string, string>> = {
  EIN: 'US:EIN',
  SSN: 'US:SSN',
  CBN: 'CA:CBN',
  RFC: 'MX:RFC',
};

/** Appendix A, p. 14: countries under US sanctions, for which no identifier schemes are listed. */
export const DBNA_COUNTRIES_WITHOUT_SCHEMES: readonly string[] = [
  'AF', 'BY', 'CD', 'CF', 'CU', 'ET', 'IQ', 'IR', 'KP', 'LB', 'LY', 'ML', 'MM', 'NI', 'RU', 'SD', 'SO', 'SS', 'SY', 'VE', 'YE', 'ZW',
];

/**
 * Apparent errors in the official Appendix A, kept as published and flagged
 * for human review rather than silently corrected.
 */
export const APPENDIX_A_ANOMALIES: readonly { schemeId: string; page: number; description: string }[] = [
  {
    schemeId: 'CY:VAT',
    page: 17,
    description:
      "'CY:VAT' is listed twice: for Cyprus (CY) and for Cambodia (ISO 3166 column 'KH'). The Cambodia row's prefix does not match its country code, " +
      'so Cambodia has no KH-prefixed scheme. Likely a typo in the source; confirm with DBNAlliance before relying on either row.',
  },
];

export interface DbnaSchemeInfo {
  /** Scheme Id as printed in Appendix A. */
  schemeId: string;
  /** True for global schemes (no country prefix): DUNS, GLN, LEI. */
  global: boolean;
  /** ISO 3166 alpha-2 country codes the scheme is listed for (empty for global). */
  countries: string[];
  rows: AppendixARow[];
}

export interface DbnaIdentifierResult extends IdentifierPolicyResult {
  scheme?: DbnaSchemeInfo;
}

export interface DbnaProfileOptions {
  /**
   * Also run Sentinel's generic format validators for schemes that have one
   * (US:EIN, GLN, DUNS). These checks are NOT part of the DBNAlliance policy;
   * their findings keep their generic codes and do not affect `conforms`.
   * Default true.
   */
  checkFormats?: boolean;
  formatRegistry?: IdentifierSchemeRegistry;
}

const SCHEMES: ReadonlyMap<string, DbnaSchemeInfo> = (() => {
  const map = new Map<string, DbnaSchemeInfo>();
  for (const row of APPENDIX_A_ROWS) {
    const key = row.schemeId.toUpperCase();
    const info = map.get(key) ?? { schemeId: row.schemeId, global: !row.schemeId.includes(':'), countries: [], rows: [] };
    info.rows.push(row);
    if (row.iso3166 !== 'A - All' && !info.countries.includes(row.iso3166)) info.countries.push(row.iso3166);
    map.set(key, info);
  }
  return map;
})();

/** All Appendix A schemes (unique scheme ids). */
export const dbnaSchemes = (): DbnaSchemeInfo[] => [...SCHEMES.values()].map((s) => ({ ...s, countries: [...s.countries], rows: [...s.rows] }));

/** Look up a scheme. Scheme identifiers are case-insensitive (section 4.2). */
export const getDbnaScheme = (scheme: string): DbnaSchemeInfo | undefined => SCHEMES.get(scheme.trim().toUpperCase());

/**
 * Section 4.2: "any non-alphanumeric characters MUST be removed". Only 0-9
 * and a-z of the English alphabet remain. Letter case is preserved: the policy
 * does not say whether values are case-sensitive (flagged for review).
 */
export const toDbnaValue = (value: string): string => value.replace(/[^0-9A-Za-z]/g, '');

/**
 * Section 4.3: where scheme and value must be one string (URLs, certificate
 * Common Names), specifications SHOULD use `{identifier scheme}::{participant ID}`,
 * e.g. `GLN::1234567890123`.
 */
export const toCombinedForm = (identifier: { scheme: string; value: string }): string => `${identifier.scheme}::${identifier.value}`;

/** Split `{scheme}::{value}` at the first '::'. Returns undefined if there is no separator. */
export function parseCombinedForm(text: string): { scheme: string; value: string } | undefined {
  const i = text.indexOf('::');
  if (i <= 0) return undefined;
  return { scheme: text.slice(0, i), value: text.slice(i + 2) };
}

const f = (code: string, severity: Finding['severity'], message: string): Finding => ({ code, severity, message });

export class DbnaIdentifierProfile implements IdentifierPolicyProfile {
  readonly id = 'dbnalliance-identifiers';
  readonly name = 'DBNAlliance Policy for Using Identifiers';
  readonly version = DBNA_IDENTIFIER_POLICY.version;
  readonly source = `DBNAlliance ${DBNA_IDENTIFIER_POLICY.title} v${DBNA_IDENTIFIER_POLICY.version}, ${DBNA_IDENTIFIER_POLICY.date} (${DBNA_IDENTIFIER_POLICY.url})`;
  private readonly checkFormats: boolean;
  private readonly formatRegistry: IdentifierSchemeRegistry;

  constructor(options: DbnaProfileOptions = {}) {
    this.checkFormats = options.checkFormats ?? true;
    this.formatRegistry = options.formatRegistry ?? defaultIdentifierRegistry;
  }

  evaluate(input: { scheme: string; value: string }): DbnaIdentifierResult {
    const findings: Finding[] = [];
    const rawScheme = input.scheme.trim();
    const scheme = getDbnaScheme(rawScheme);

    // Value representation (section 4.2).
    const value = toDbnaValue(input.value);
    if (!value) {
      findings.push(f('DBNA_VALUE_EMPTY', 'critical', 'The identifier has no alphanumeric characters.'));
    } else if (value !== input.value) {
      findings.push(f('DBNA_NON_ALPHANUMERIC_REMOVED', 'info', `Non-alphanumeric characters removed: '${input.value}' -> '${value}' (policy section 4.2).`));
    }

    // Scheme must be in Appendix A (section 4.2).
    if (!scheme) {
      const replacement = DBNA_REMOVED_SCHEMES[rawScheme.toUpperCase()];
      const country = rawScheme.includes(':') ? rawScheme.split(':')[0]!.toUpperCase() : undefined;
      findings.push(
        replacement
          ? f('DBNA_SCHEME_REMOVED', 'critical', `Scheme '${rawScheme}' was removed from Appendix A; use '${replacement}'.`)
          : f(
              'DBNA_SCHEME_UNSUPPORTED',
              'critical',
              `Scheme '${rawScheme}' is not listed in Appendix A of the ${this.name} v${this.version}.` +
                (country && DBNA_COUNTRIES_WITHOUT_SCHEMES.includes(country)
                  ? ` Appendix A lists no schemes for ${country} (US sanctions).`
                  : ''),
            ),
      );
    } else {
      const anomaly = APPENDIX_A_ANOMALIES.find((a) => a.schemeId.toUpperCase() === scheme.schemeId.toUpperCase());
      if (anomaly) findings.push(f('DBNA_APPENDIX_A_ANOMALY', 'warning', anomaly.description));
    }

    const conforms = !findings.some((x) => x.severity === 'critical');

    // Optional generic format checks (not policy requirements).
    let formatCritical = false;
    if (scheme && value && this.checkFormats) {
      const validator = this.formatRegistry.resolve(scheme.schemeId);
      if (validator && validator.id.toUpperCase() === scheme.schemeId.toUpperCase()) {
        const normalized = validator.normalize(value);
        const formatFindings =
          normalized === null
            ? [f('IDENTIFIER_FORMAT_INVALID', 'critical', `Value is not a valid ${validator.name}.`)]
            : validator.validate(normalized);
        findings.push(...formatFindings);
        formatCritical = formatFindings.some((x) => x.severity === 'critical');
      }
    }

    return {
      profile: { id: this.id, version: this.version },
      supported: !!scheme,
      conforms,
      valid: conforms && !formatCritical,
      identifier: { scheme: scheme?.schemeId ?? rawScheme, value, raw: input.value },
      findings,
      ...(scheme && { scheme: { ...scheme, countries: [...scheme.countries], rows: [...scheme.rows] } }),
    };
  }

  /** Evaluate a combined `{scheme}::{value}` string (section 4.3). */
  evaluateCombined(text: string): DbnaIdentifierResult {
    const parsed = parseCombinedForm(text);
    if (!parsed) {
      return {
        profile: { id: this.id, version: this.version },
        supported: false,
        conforms: false,
        valid: false,
        identifier: { scheme: '', value: '', raw: text },
        findings: [f('DBNA_COMBINED_FORM_INVALID', 'critical', `'${text}' is not in the '{identifier scheme}::{participant ID}' form (section 4.3).`)],
      };
    }
    return this.evaluate(parsed);
  }
}

/** Ready-to-use profile with default options. */
export const dbnaIdentifierProfile = new DbnaIdentifierProfile();
