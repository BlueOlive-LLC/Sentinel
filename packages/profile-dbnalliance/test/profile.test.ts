// Tests for the DBNAlliance identifier profile against the Policy for Using
// Identifiers v1.2.1 (March 2024). Identifier values below are fictional.
import { describe, expect, it } from 'vitest';
import { normalizeIdentifier } from '@blueolive/sentinel-core';
import {
  APPENDIX_A_ANOMALIES,
  APPENDIX_A_ROWS,
  DbnaIdentifierProfile,
  dbnaIdentifierProfile as dbna,
  dbnaSchemes,
  getDbnaScheme,
  parseCombinedForm,
  toCombinedForm,
  toDbnaValue,
} from '@blueolive/sentinel-profile-dbnalliance';

const codes = (r: { findings: { code: string }[] }) => r.findings.map((f) => f.code);

describe('Appendix A data', () => {
  it('contains every row of Appendix A (pages 14-19): 205 rows, 204 unique scheme ids', () => {
    expect(APPENDIX_A_ROWS).toHaveLength(205);
    expect(dbnaSchemes()).toHaveLength(204);
    const perPage = APPENDIX_A_ROWS.reduce<Record<number, number>>((a, r) => ((a[r.page] = (a[r.page] ?? 0) + 1), a), {});
    expect(perPage).toEqual({ 14: 18, 15: 45, 16: 45, 17: 45, 18: 45, 19: 7 });
    expect(APPENDIX_A_ROWS[0]!.schemeId).toBe('DUNS');
    expect(APPENDIX_A_ROWS.at(-1)!.schemeId).toBe('VA:VAT');
  });

  it('has exactly three global schemes, without country prefix', () => {
    expect(dbnaSchemes().filter((s) => s.global).map((s) => s.schemeId)).toEqual(['DUNS', 'GLN', 'LEI']);
  });

  it('prefixes every country-specific scheme with a two-letter code matching its ISO 3166 column (except the flagged anomaly)', () => {
    const mismatches = APPENDIX_A_ROWS.filter((r) => r.schemeId.includes(':')).filter((r) => r.schemeId.split(':')[0] !== r.iso3166);
    expect(mismatches.map((r) => `${r.schemeId}/${r.iso3166}`)).toEqual(['CY:VAT/KH']);
    expect(APPENDIX_A_ANOMALIES.map((a) => a.schemeId)).toEqual(['CY:VAT']);
    for (const r of APPENDIX_A_ROWS) expect(r.schemeId).toMatch(/^([A-Z]{2}:)?[A-Z]+$/);
  });

  it('lists no scheme for countries Appendix A says are excluded (US sanctions)', () => {
    for (const cc of ['IR', 'RU', 'KP', 'CU', 'VE']) expect(APPENDIX_A_ROWS.some((r) => r.iso3166 === cc)).toBe(false);
  });
});

describe('scheme recognition', () => {
  it('verifies the three schemes Sentinel already supported: US:EIN, GLN, DUNS', () => {
    expect(getDbnaScheme('US:EIN')).toMatchObject({ schemeId: 'US:EIN', global: false, countries: ['US'] });
    expect(getDbnaScheme('GLN')).toMatchObject({ schemeId: 'GLN', global: true, countries: [] });
    expect(getDbnaScheme('DUNS')).toMatchObject({ schemeId: 'DUNS', global: true, countries: [] });
  });

  it('recognizes schemes across Appendix A', () => {
    for (const id of ['LEI', 'US:SSN', 'CA:CBN', 'MX:RFC', 'GB:VAT', 'FR:SIRET', 'AU:ABN', 'IN:GSTIN', 'PK:TIN', 'VA:VAT']) {
      expect(dbna.evaluate({ scheme: id, value: 'ABC123' }).supported, id).toBe(true);
    }
  });

  it('matches scheme identifiers case-insensitively and outputs the Appendix A spelling', () => {
    for (const s of ['us:ein', 'Us:Ein', ' US:EIN ', 'gln', 'Gln']) {
      const r = dbna.evaluate({ scheme: s, value: '123456789' });
      expect(r.supported, s).toBe(true);
      expect(r.identifier.scheme).toBe(s.trim().toUpperCase() === 'GLN' ? 'GLN' : 'US:EIN');
    }
  });
});

describe('country-specific and global identifiers', () => {
  it('country-specific: US:EIN 12-3456789 -> US:EIN 123456789 (the policy example)', () => {
    const r = dbna.evaluate({ scheme: 'US:EIN', value: '12-3456789' });
    expect(r).toMatchObject({ supported: true, conforms: true, valid: true, identifier: { scheme: 'US:EIN', value: '123456789', raw: '12-3456789' } });
    expect(r.scheme).toMatchObject({ global: false, countries: ['US'] });
    expect(codes(r)).toEqual(['DBNA_NON_ALPHANUMERIC_REMOVED']);
  });

  it('global: GLN 1234567890123 (the policy example in section 4.3)', () => {
    const r = dbna.evaluate({ scheme: 'GLN', value: '1234567890123' });
    expect(r).toMatchObject({ supported: true, conforms: true, identifier: { scheme: 'GLN', value: '1234567890123' } });
    expect(r.scheme!.global).toBe(true);
  });

  it('country-specific scheme with letters keeps them (FR:VAT, fictional value)', () => {
    const r = dbna.evaluate({ scheme: 'fr:vat', value: 'FR 12 345 678 901' });
    expect(r.identifier).toEqual({ scheme: 'FR:VAT', value: 'FR12345678901', raw: 'FR 12 345 678 901' });
    expect(r.conforms).toBe(true);
  });
});

describe('identifier normalization (section 4.2)', () => {
  it('removes every non-alphanumeric character, including non-English letters', () => {
    expect(toDbnaValue(' 12-34.56/78_9 ')).toBe('123456789');
    expect(toDbnaValue('AB:cd#12')).toBe('ABcd12');
    expect(toDbnaValue('ÉÑ12')).toBe('12');
  });

  it('preserves letter case (the policy does not say values are case-insensitive)', () => {
    expect(dbna.evaluate({ scheme: 'LEI', value: 'abc123' }).identifier.value).toBe('abc123');
  });

  it('rejects a value with no alphanumeric characters', () => {
    const r = dbna.evaluate({ scheme: 'US:EIN', value: '--' });
    expect(r.conforms).toBe(false);
    expect(codes(r)).toContain('DBNA_VALUE_EMPTY');
  });
});

describe('unsupported schemes', () => {
  it('flags a scheme that is not in Appendix A, but keeps it', () => {
    const r = dbna.evaluate({ scheme: 'XX:LOCAL', value: 'A-1' });
    expect(r).toMatchObject({ supported: false, conforms: false, valid: false, identifier: { scheme: 'XX:LOCAL', value: 'A1' } });
    expect(codes(r)).toContain('DBNA_SCHEME_UNSUPPORTED');
  });

  it('flags the removed legacy schemes and names their replacement', () => {
    const r = dbna.evaluate({ scheme: 'EIN', value: '123456789' });
    expect(codes(r)).toEqual(['DBNA_SCHEME_REMOVED']);
    expect(r.findings[0]!.message).toContain('US:EIN');
    for (const [old, twin] of [['SSN', 'US:SSN'], ['CBN', 'CA:CBN'], ['RFC', 'MX:RFC']]) {
      expect(dbna.evaluate({ scheme: old!, value: '1' }).findings[0]!.message).toContain(twin);
    }
  });

  it('does not accept Sentinel generic aliases under the DBNAlliance profile', () => {
    for (const alias of ['US-EIN', 'USEIN', 'GS1:GLN', 'D-U-N-S']) expect(dbna.evaluate({ scheme: alias, value: '123456789' }).supported, alias).toBe(false);
  });

  it('mentions the sanctions exclusion for countries without schemes', () => {
    expect(dbna.evaluate({ scheme: 'IR:TIN', value: '1' }).findings[0]!.message).toContain('sanctions');
  });

  it('generic mode still supports the same unknown scheme', () => {
    const generic = normalizeIdentifier({ scheme: 'XX:LOCAL', value: 'A-1' });
    expect(generic.valid).toBe(true);
    expect(generic.identifier.value).toBe('A-1'); // generic mode does not apply the DBNAlliance alphanumeric rule
  });

  it('flags the Appendix A anomaly for CY:VAT without rejecting it', () => {
    const r = dbna.evaluate({ scheme: 'CY:VAT', value: 'CY00000000X' });
    expect(r.conforms).toBe(true);
    expect(codes(r)).toEqual(['DBNA_APPENDIX_A_ANOMALY']);
    expect(r.scheme!.countries).toEqual(['CY', 'KH']);
  });
});

describe('invalid identifier formats (generic validators, not policy rules)', () => {
  it('a 9-digit-rule violation for US:EIN is reported but does not affect policy conformance', () => {
    const r = dbna.evaluate({ scheme: 'US:EIN', value: '12-345' });
    expect(r.conforms).toBe(true);
    expect(r.valid).toBe(false);
    expect(codes(r)).toContain('IDENTIFIER_FORMAT_INVALID');
  });

  it('GLN check digit is checked by the generic validator', () => {
    expect(dbna.evaluate({ scheme: 'GLN', value: '4006381333932' })).toMatchObject({ conforms: true, valid: false });
    expect(dbna.evaluate({ scheme: 'GLN', value: '4006381333931' })).toMatchObject({ conforms: true, valid: true });
  });

  it('format checks can be switched off to apply the policy alone', () => {
    const policyOnly = new DbnaIdentifierProfile({ checkFormats: false });
    expect(policyOnly.evaluate({ scheme: 'US:EIN', value: '12-345' })).toMatchObject({ conforms: true, valid: true });
  });
});

describe('combined scheme::value form (section 4.3)', () => {
  it('formats and parses {identifier scheme}::{participant ID}', () => {
    expect(toCombinedForm({ scheme: 'GLN', value: '1234567890123' })).toBe('GLN::1234567890123');
    expect(parseCombinedForm('GLN::1234567890123')).toEqual({ scheme: 'GLN', value: '1234567890123' });
    expect(parseCombinedForm('US:EIN::123456789')).toEqual({ scheme: 'US:EIN', value: '123456789' });
    expect(parseCombinedForm('no-separator')).toBeUndefined();
  });

  it('evaluates a combined string', () => {
    expect(dbna.evaluateCombined('us:ein::12-3456789').identifier).toEqual({ scheme: 'US:EIN', value: '123456789', raw: '12-3456789' });
    expect(codes(dbna.evaluateCombined('123456789'))).toEqual(['DBNA_COMBINED_FORM_INVALID']);
  });
});
