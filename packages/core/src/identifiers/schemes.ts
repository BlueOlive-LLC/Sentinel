import type { Finding } from '../schemas/common.js';

export interface IdentifierScheme {
  /** Canonical scheme id, e.g. 'US:EIN'. */
  readonly id: string;
  readonly name: string;
  /** Other spellings that resolve to this scheme, e.g. 'EIN', 'us-ein'. */
  readonly aliases?: readonly string[];
  /** Turn a raw value into its canonical form. Returns null if it cannot be normalized. */
  normalize(raw: string): string | null;
  /** Validate an already-normalized value. Return findings; any critical finding means invalid. */
  validate(normalized: string): Finding[];
}

const digitsOnly = (raw: string, allowed: RegExp): string | null => {
  const trimmed = raw.trim();
  if (!allowed.test(trimmed)) return null;
  return trimmed.replace(/\D/g, '');
};

/** GS1 mod-10 check digit, used by GLN. */
export function gs1CheckDigitValid(digits: string): boolean {
  const body = digits.slice(0, -1);
  const check = Number(digits.at(-1));
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const n = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10 === check;
}

// IRS campus prefixes that have been assigned to EINs.
const EIN_PREFIXES = new Set([
  '01', '02', '03', '04', '05', '06', '10', '11', '12', '13', '14', '15', '16',
  '20', '21', '22', '23', '24', '25', '26', '27',
  ...Array.from({ length: 19 }, (_, i) => String(30 + i)), // 30-48
  ...Array.from({ length: 19 }, (_, i) => String(50 + i)), // 50-68
  '71', '72', '73', '74', '75', '76', '77',
  '80', '81', '82', '83', '84', '85', '86', '87', '88',
  '90', '91', '92', '93', '94', '95', '98', '99',
]);

/** US Employer Identification Number. '12-3456789' -> '123456789'. */
export const usEin: IdentifierScheme = {
  id: 'US:EIN',
  name: 'US Employer Identification Number',
  aliases: ['EIN', 'US-EIN', 'USEIN'],
  normalize: (raw) => digitsOnly(raw, /^[\d\s-]+$/),
  validate(value) {
    if (!/^\d{9}$/.test(value)) {
      return [{ code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: 'An EIN must have exactly 9 digits.' }];
    }
    if (!EIN_PREFIXES.has(value.slice(0, 2))) {
      return [
        {
          code: 'IDENTIFIER_PREFIX_UNASSIGNED',
          severity: 'warning',
          message: `EIN prefix ${value.slice(0, 2)} is not a known IRS-assigned prefix.`,
        },
      ];
    }
    return [];
  },
};

/** GS1 Global Location Number (13 digits with a GS1 check digit). */
export const gln: IdentifierScheme = {
  id: 'GLN',
  name: 'GS1 Global Location Number',
  aliases: ['GS1:GLN', 'GS1-GLN'],
  normalize: (raw) => digitsOnly(raw, /^[\d\s-]+$/),
  validate(value) {
    if (!/^\d{13}$/.test(value)) {
      return [{ code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: 'A GLN must have exactly 13 digits.' }];
    }
    if (!gs1CheckDigitValid(value)) {
      return [{ code: 'IDENTIFIER_CHECK_DIGIT_INVALID', severity: 'critical', message: 'GLN check digit does not match.' }];
    }
    return [];
  },
};

/** Dun & Bradstreet D-U-N-S Number (9 digits, no check digit). */
export const duns: IdentifierScheme = {
  id: 'DUNS',
  name: 'D-U-N-S Number',
  aliases: ['D-U-N-S', 'DUNS-NUMBER'],
  normalize: (raw) => digitsOnly(raw, /^[\d\s-]+$/),
  validate(value) {
    if (!/^\d{9}$/.test(value)) {
      return [{ code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: 'A D-U-N-S Number must have exactly 9 digits.' }];
    }
    return [];
  },
};

export const builtInSchemes: readonly IdentifierScheme[] = [usEin, gln, duns];
