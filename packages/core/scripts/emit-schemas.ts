/**
 * Writes the published JSON Schemas (draft 2020-12) to packages/core/schemas.
 * The zod schemas in src/schemas are the single source of truth.
 * Run: npm run schemas
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  BusinessIdentifier,
  ConsentRecord,
  DelegatedAuthority,
  IdentityVerificationResult,
  SCHEMA_VERSION,
  VerificationRecord,
} from '../src/index.js';

export const publishedSchemas = {
  'verification-record': VerificationRecord,
  'identity-verification-result': IdentityVerificationResult,
  'delegated-authority': DelegatedAuthority,
  'consent-record': ConsentRecord,
  'business-identifier': BusinessIdentifier,
} as const;

export function toJsonSchema(name: string, schema: z.ZodType) {
  return {
    $id: `https://sentinel.example/schemas/${SCHEMA_VERSION}/${name}.schema.json`,
    ...z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'schemas');
  mkdirSync(outDir, { recursive: true });
  for (const [name, schema] of Object.entries(publishedSchemas)) {
    const file = join(outDir, `${name}.schema.json`);
    writeFileSync(file, JSON.stringify(toJsonSchema(name, schema), null, 2) + '\n');
    console.log(`wrote ${file}`);
  }
}
