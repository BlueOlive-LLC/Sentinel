// Release hygiene: every package ships the same LICENSE and NOTICE as the
// repository root, a README, and complete license metadata (Apache-2.0 §4).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const packages = ['core', 'profile-dbnalliance', 'provider-didit', 'store-mysql'];

describe('distribution files', () => {
  for (const pkg of packages) {
    it(`${pkg} ships LICENSE and NOTICE identical to the root, plus a README and license metadata`, () => {
      for (const f of ['LICENSE', 'NOTICE']) {
        expect(readFileSync(root(`packages/${pkg}/${f}`), 'utf8'), `${pkg}/${f}`).toBe(readFileSync(root(f), 'utf8'));
      }
      expect(existsSync(root(`packages/${pkg}/README.md`))).toBe(true);
      const json = JSON.parse(readFileSync(root(`packages/${pkg}/package.json`), 'utf8'));
      expect(json.name).toMatch(/^@blueolive\/sentinel-/);
      expect(json.license).toBe('Apache-2.0');
      expect(json.author).toBe('Blue Olive LLC');
      expect(json.keywords?.length).toBeGreaterThan(0);
      expect(json.files).toEqual(expect.arrayContaining(['dist', 'LICENSE', 'NOTICE', 'README.md']));
    });
  }
});
