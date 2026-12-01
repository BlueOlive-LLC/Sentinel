import type { Pool } from 'mysql2/promise';

export interface MySqlStoreOptions {
  /** Prefix for all Sentinel tables. Letters, digits and underscores only. Default 'sentinel_'. */
  tablePrefix?: string;
}

export const resolvePrefix = (options: MySqlStoreOptions = {}) => {
  const prefix = options.tablePrefix ?? 'sentinel_';
  if (!/^[A-Za-z0-9_]{0,32}$/.test(prefix)) throw new Error(`Invalid table prefix '${prefix}'.`);
  return prefix;
};

export const tableNames = (prefix: string) => ({
  evidence: `\`${prefix}evidence_records\``,
  sessions: `\`${prefix}verification_sessions\``,
  events: `\`${prefix}processed_events\``,
});

/**
 * DDL for MySQL 5.7+/8.x and MariaDB 10.4+. Documents are stored as LONGTEXT
 * (not JSON) so the exact bytes, and therefore the integrity hash, survive.
 */
export function schemaStatements(options: MySqlStoreOptions = {}): string[] {
  const t = tableNames(resolvePrefix(options));
  const table = `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`;
  return [
    `CREATE TABLE IF NOT EXISTS ${t.evidence} (
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  id VARCHAR(191) NOT NULL,
  subject_type VARCHAR(32) NOT NULL,
  subject_id VARCHAR(191) NOT NULL,
  kind VARCHAR(64) NOT NULL,
  supersedes VARCHAR(191) NULL,
  verified_at DATETIME(3) NOT NULL,
  recorded_at DATETIME(3) NOT NULL,
  record_json LONGTEXT NOT NULL,
  record_sha256 CHAR(64) NOT NULL,
  PRIMARY KEY (seq),
  UNIQUE KEY uq_evidence_id (id),
  KEY ix_evidence_subject (subject_type, subject_id, kind, seq)
) ${table}`,
    `CREATE TABLE IF NOT EXISTS ${t.sessions} (
  id VARCHAR(191) NOT NULL,
  external_reference VARCHAR(191) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  provider_session_id VARCHAR(191) NULL,
  link_token_hash CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  outcome VARCHAR(16) NOT NULL,
  link_expires_at DATETIME(3) NOT NULL,
  version INT UNSIGNED NOT NULL,
  session_json LONGTEXT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_session_link (link_token_hash),
  UNIQUE KEY uq_session_provider (provider, provider_session_id),
  KEY ix_session_external (external_reference, created_at)
) ${table}`,
    `CREATE TABLE IF NOT EXISTS ${t.events} (
  provider VARCHAR(64) NOT NULL,
  event_id VARCHAR(191) NOT NULL,
  processed_at DATETIME(3) NOT NULL,
  PRIMARY KEY (provider, event_id)
) ${table}`,
  ];
}

/** Create the tables if they do not exist. Safe to run on every start. */
export async function migrate(pool: Pool, options: MySqlStoreOptions = {}): Promise<void> {
  for (const sql of schemaStatements(options)) await pool.query(sql);
}

/**
 * Optional: database triggers that reject UPDATE and DELETE on evidence
 * records, so history stays immutable even for direct SQL access. Needs the
 * TRIGGER privilege (and, with binary logging on, SUPER or
 * log_bin_trust_function_creators). Drop the triggers deliberately if a legal
 * erasure ever requires removing a record.
 */
export async function installImmutabilityTriggers(pool: Pool, options: MySqlStoreOptions = {}): Promise<void> {
  const prefix = resolvePrefix(options);
  const t = tableNames(prefix);
  for (const op of ['UPDATE', 'DELETE'] as const) {
    const name = `\`${prefix}evidence_no_${op.toLowerCase()}\``;
    await pool.query(`DROP TRIGGER IF EXISTS ${name}`);
    await pool.query(
      `CREATE TRIGGER ${name} BEFORE ${op} ON ${t.evidence} FOR EACH ROW
       SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sentinel evidence records are append-only'`,
    );
  }
}
