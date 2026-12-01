import type { Finding } from '../schemas/common.js';
import type { IdentifierValidationResult } from '../schemas/business.js';
import { builtInSchemes, type IdentifierScheme } from './schemes.js';

const keyOf = (scheme: string) => scheme.trim().toUpperCase().replace(/[\s_]+/g, '-');

/** Resolves scheme ids and aliases to schemes. Consumers can register their own. */
export class IdentifierSchemeRegistry {
  private readonly byKey = new Map<string, IdentifierScheme>();

  constructor(schemes: readonly IdentifierScheme[] = builtInSchemes) {
    for (const s of schemes) this.register(s);
  }

  register(scheme: IdentifierScheme): this {
    for (const k of [scheme.id, ...(scheme.aliases ?? [])]) {
      const key = keyOf(k);
      const existing = this.byKey.get(key);
      if (existing && existing.id !== scheme.id) {
        throw new Error(`Identifier scheme key '${k}' is already used by '${existing.id}'.`);
      }
      this.byKey.set(key, scheme);
    }
    return this;
  }

  resolve(scheme: string): IdentifierScheme | undefined {
    return this.byKey.get(keyOf(scheme));
  }

  /**
   * Normalize and validate an identifier. The scheme is always preserved.
   *
   * Generic mode: an unregistered scheme is still supported. It is kept as
   * given (never guessed), its value is only trimmed, its format is not
   * checked, and an IDENTIFIER_SCHEME_UNKNOWN warning says so. Network rules
   * such as "scheme must be on an approved list" belong in an
   * IdentifierPolicyProfile, not here.
   */
  normalize(input: { scheme: string; value: string }): IdentifierValidationResult {
    const scheme = this.resolve(input.scheme);
    if (!scheme) {
      const value = input.value.trim();
      const findings: Finding[] = [
        {
          code: 'IDENTIFIER_SCHEME_UNKNOWN',
          severity: 'warning',
          message: `Identifier scheme '${input.scheme.trim()}' has no registered validator; its format was not checked.`,
        },
      ];
      if (!value) findings.push({ code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: 'Identifier value is empty.' });
      return {
        identifier: { scheme: input.scheme.trim(), value, raw: input.value },
        valid: value.length > 0,
        findings,
      };
    }

    const normalized = scheme.normalize(input.value);
    if (normalized === null || normalized === '') {
      return {
        identifier: { scheme: scheme.id, value: input.value.trim(), raw: input.value },
        valid: false,
        findings: [
          { code: 'IDENTIFIER_FORMAT_INVALID', severity: 'critical', message: `Value is not a valid ${scheme.name}.` },
        ],
      };
    }

    const findings: Finding[] = scheme.validate(normalized);
    return {
      identifier: { scheme: scheme.id, value: normalized, raw: input.value },
      valid: !findings.some((f) => f.severity === 'critical'),
      findings,
    };
  }
}

export const defaultIdentifierRegistry = new IdentifierSchemeRegistry();

/** Shortcut using the built-in schemes. */
export const normalizeIdentifier = (input: { scheme: string; value: string }) =>
  defaultIdentifierRegistry.normalize(input);
