import { describe, expect, it } from 'vitest';
import { IdentifierSchemeRegistry, gs1CheckDigitValid, normalizeIdentifier } from '@blueolive/sentinel-core';

describe('identifier normalization', () => {
  it('normalizes US:EIN 12-3456789 to 123456789 and keeps the scheme', () => {
    const r = normalizeIdentifier({ scheme: 'US:EIN', value: '12-3456789' });
    expect(r.identifier).toEqual({ scheme: 'US:EIN', value: '123456789', raw: '12-3456789' });
    expect(r.valid).toBe(true);
    expect(r.findings).toEqual([]);
  });

  it('resolves scheme aliases to the canonical id', () => {
    expect(normalizeIdentifier({ scheme: 'ein', value: '12 3456789' }).identifier.scheme).toBe('US:EIN');
    expect(normalizeIdentifier({ scheme: 'us-ein', value: '123456789' }).identifier.scheme).toBe('US:EIN');
  });

  it('rejects EINs with the wrong length or letters', () => {
    expect(normalizeIdentifier({ scheme: 'US:EIN', value: '12-34567' }).valid).toBe(false);
    const letters = normalizeIdentifier({ scheme: 'US:EIN', value: '12-34S6789' });
    expect(letters.valid).toBe(false);
    expect(letters.findings[0]?.code).toBe('IDENTIFIER_FORMAT_INVALID');
  });

  it('warns, but does not invalidate, an unassigned EIN prefix', () => {
    const r = normalizeIdentifier({ scheme: 'US:EIN', value: '07-1234567' });
    expect(r.valid).toBe(true);
    expect(r.findings.map((f) => f.code)).toEqual(['IDENTIFIER_PREFIX_UNASSIGNED']);
  });

  it('validates GLN check digits', () => {
    expect(gs1CheckDigitValid('4006381333931')).toBe(true);
    expect(normalizeIdentifier({ scheme: 'GLN', value: '4006381333931' }).valid).toBe(true);
    expect(normalizeIdentifier({ scheme: 'GLN', value: '4006381333932' }).findings[0]?.code).toBe(
      'IDENTIFIER_CHECK_DIGIT_INVALID',
    );
  });

  it('supports unknown schemes in generic mode: preserved, not guessed, flagged as unchecked', () => {
    const r = normalizeIdentifier({ scheme: 'XX:LOCAL', value: ' AB-12 ' });
    expect(r.identifier).toEqual({ scheme: 'XX:LOCAL', value: 'AB-12', raw: ' AB-12 ' });
    expect(r.valid).toBe(true);
    expect(r.findings).toEqual([expect.objectContaining({ code: 'IDENTIFIER_SCHEME_UNKNOWN', severity: 'warning' })]);
    expect(normalizeIdentifier({ scheme: 'XX:LOCAL', value: '  ' }).valid).toBe(false);
  });

  it('lets consumers register their own schemes', () => {
    const registry = new IdentifierSchemeRegistry().register({
      id: 'EX:MEMBER',
      name: 'Example network member number',
      normalize: (raw) => raw.trim().toUpperCase(),
      validate: (v) => (/^M\d{4}$/.test(v) ? [] : [{ code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: 'bad' }]),
    });
    expect(registry.normalize({ scheme: 'ex:member', value: 'm1234' }).identifier.value).toBe('M1234');
  });

  it('refuses to register a conflicting alias', () => {
    expect(() =>
      new IdentifierSchemeRegistry().register({ id: 'OTHER', name: 'x', aliases: ['EIN'], normalize: (r) => r, validate: () => [] }),
    ).toThrow(/already used/);
  });
});
