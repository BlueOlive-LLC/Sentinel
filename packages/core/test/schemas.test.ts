import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConsentRecord, DelegatedAuthority, IdentityVerificationResult } from '@blueolive/sentinel-core';
import { publishedSchemas, toJsonSchema } from '../scripts/emit-schemas.js';
import { authority, consent, passedIdentity } from './fixtures.js';

describe('schemas', () => {
  it('accepts the fictional fixtures', () => {
    expect(() => IdentityVerificationResult.parse(passedIdentity)).not.toThrow();
    expect(() => DelegatedAuthority.parse(authority())).not.toThrow();
    expect(() => ConsentRecord.parse(consent())).not.toThrow();
  });

  it('rejects an authority with no scope or a non-participant subject', () => {
    expect(() => DelegatedAuthority.parse(authority({ scope: [] }))).toThrow();
    expect(() => DelegatedAuthority.parse(authority({ participant: { type: 'person', id: 'x' } }))).toThrow();
  });

  it('published JSON Schema files match the zod source (run `npm run schemas` if this fails)', () => {
    for (const [name, schema] of Object.entries(publishedSchemas)) {
      const file = join(fileURLToPath(new URL('../schemas/', import.meta.url)), `${name}.schema.json`);
      const onDisk = JSON.parse(readFileSync(file, 'utf8'));
      expect(onDisk).toEqual(JSON.parse(JSON.stringify(toJsonSchema(name, schema))));
    }
  });
});
