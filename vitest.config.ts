import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // Order matters: the more specific subpath first.
    alias: [
      { find: '@sentinel/provider-didit/testing', replacement: src('./packages/provider-didit/src/testing/index.ts') },
      { find: '@sentinel/provider-didit', replacement: src('./packages/provider-didit/src/index.ts') },
      { find: '@sentinel/store-mysql', replacement: src('./packages/store-mysql/src/index.ts') },
      { find: '@sentinel/profile-dbnalliance', replacement: src('./packages/profile-dbnalliance/src/index.ts') },
      { find: '@sentinel/core', replacement: src('./packages/core/src/index.ts') },
    ],
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'examples/**/*.test.ts'],
    testTimeout: 20000,
    // MySQL suites share one database; run files one at a time to keep logs readable.
    fileParallelism: false,
  },
});
