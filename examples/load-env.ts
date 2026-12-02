import { existsSync } from 'node:fs';

/**
 * Loads ./.env into process.env when the file exists (variables already set in
 * the shell win). Uses process.loadEnvFile (Node >= 20.12). Avoids the
 * `--env-file-if-exists` CLI flag, which older Node 20 releases reject
 * (tested: 20.18.3 rejects it, 20.20.2 accepts it).
 */
export function loadDotEnv(path = '.env'): void {
  if (!existsSync(path)) return;
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(path);
  else console.warn(`Cannot load ${path} automatically on Node ${process.version} (needs >= 20.12). Set the variables in your shell.`);
}
