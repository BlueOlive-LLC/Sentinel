import { createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import {
  DuplicateRecordError,
  VersionConflictError,
  type IEvidenceStore,
  type IVerificationSessionStore,
  type ListRecordsOptions,
  type SubjectRef,
  type VerificationRecord,
  type VerificationSession,
} from '@blueolive/sentinel-core';
import { resolvePrefix, tableNames, type MySqlStoreOptions } from './schema.js';

const ER_DUP_ENTRY = 1062;
const isDuplicate = (err: unknown) => (err as { errno?: number })?.errno === ER_DUP_ENTRY;

/** ISO 8601 -> 'YYYY-MM-DD HH:MM:SS.mmm' in UTC, independent of connection time zone. */
const sqlTime = (iso: string) => new Date(iso).toISOString().replace('T', ' ').replace('Z', '');
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const text = (v: unknown) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

export class EvidenceIntegrityError extends Error {
  constructor(id: string) {
    super(`Stored evidence record '${id}' does not match its integrity hash.`);
    this.name = 'EvidenceIntegrityError';
  }
}

/**
 * Append-only MySQL evidence store. The code never issues UPDATE or DELETE on
 * evidence; see installImmutabilityTriggers() to enforce that in the database.
 * Each row carries a SHA-256 of its JSON, checked on every read.
 */
export class MySqlEvidenceStore implements IEvidenceStore {
  private readonly t;

  constructor(
    private readonly pool: Pool,
    options: MySqlStoreOptions = {},
  ) {
    this.t = tableNames(resolvePrefix(options));
  }

  async append(record: VerificationRecord): Promise<void> {
    const json = JSON.stringify(record);
    try {
      await this.pool.execute(
        `INSERT INTO ${this.t.evidence}
           (id, subject_type, subject_id, kind, supersedes, verified_at, recorded_at, record_json, record_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.subject.type,
          record.subject.id,
          record.kind,
          record.supersedes ?? null,
          sqlTime(record.verifiedAt),
          sqlTime(record.recordedAt),
          json,
          sha256(json),
        ],
      );
    } catch (err) {
      if (isDuplicate(err)) throw new DuplicateRecordError(record.id);
      throw err;
    }
  }

  async get(id: string): Promise<VerificationRecord | undefined> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT id, record_json, record_sha256 FROM ${this.t.evidence} WHERE id = ?`,
      [id],
    );
    return rows[0] ? this.read(rows[0]) : undefined;
  }

  async listBySubject(subject: SubjectRef, options: ListRecordsOptions = {}): Promise<VerificationRecord[]> {
    const params: string[] = [subject.type, subject.id];
    let sql = `SELECT id, record_json, record_sha256 FROM ${this.t.evidence} WHERE subject_type = ? AND subject_id = ?`;
    if (options.kind) {
      sql += ' AND kind = ?';
      params.push(options.kind);
    }
    const [rows] = await this.pool.execute<RowDataPacket[]>(`${sql} ORDER BY seq ASC`, params);
    return rows.map((r) => this.read(r));
  }

  private read(row: RowDataPacket): VerificationRecord {
    const json = text(row.record_json);
    if (sha256(json) !== text(row.record_sha256)) throw new EvidenceIntegrityError(text(row.id));
    return JSON.parse(json) as VerificationRecord;
  }
}

/** MySQL store for verification sessions (mutable, optimistic locking) and processed webhook events. */
export class MySqlVerificationSessionStore implements IVerificationSessionStore {
  private readonly t;

  constructor(
    private readonly pool: Pool,
    options: MySqlStoreOptions = {},
  ) {
    this.t = tableNames(resolvePrefix(options));
  }

  async create(session: VerificationSession): Promise<void> {
    await this.pool.execute(
      `INSERT INTO ${this.t.sessions}
         (id, external_reference, provider, provider_session_id, link_token_hash, status, outcome,
          link_expires_at, version, session_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.externalReference,
        session.provider,
        session.providerSessionId ?? null,
        session.linkTokenHash,
        session.status,
        session.outcome,
        sqlTime(session.linkExpiresAt),
        session.version,
        JSON.stringify(session),
        sqlTime(session.createdAt),
        sqlTime(session.updatedAt),
      ],
    );
  }

  get(id: string) {
    return this.one(`id = ?`, [id]);
  }

  getByLinkTokenHash(hash: string) {
    return this.one(`link_token_hash = ?`, [hash]);
  }

  getByProviderSessionId(provider: string, providerSessionId: string) {
    return this.one(`provider = ? AND provider_session_id = ?`, [provider, providerSessionId]);
  }

  async listByExternalReference(externalReference: string): Promise<VerificationSession[]> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT session_json FROM ${this.t.sessions} WHERE external_reference = ? ORDER BY created_at DESC, id DESC`,
      [externalReference],
    );
    return rows.map((r) => JSON.parse(text(r.session_json)) as VerificationSession);
  }

  async update(session: VerificationSession, expectedVersion: number): Promise<void> {
    let result: ResultSetHeader;
    try {
      [result] = await this.pool.execute<ResultSetHeader>(
        `UPDATE ${this.t.sessions}
            SET provider_session_id = ?, status = ?, outcome = ?, link_expires_at = ?, version = ?,
                session_json = ?, updated_at = ?
          WHERE id = ? AND version = ?`,
        [
          session.providerSessionId ?? null,
          session.status,
          session.outcome,
          sqlTime(session.linkExpiresAt),
          session.version,
          JSON.stringify(session),
          sqlTime(session.updatedAt),
          session.id,
          expectedVersion,
        ],
      );
    } catch (err) {
      // Another session already claims this provider session id.
      if (isDuplicate(err)) throw new VersionConflictError(session.id);
      throw err;
    }
    if (result.affectedRows !== 1) throw new VersionConflictError(session.id);
  }

  async hasProcessedEvent(provider: string, eventId: string): Promise<boolean> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT 1 FROM ${this.t.events} WHERE provider = ? AND event_id = ?`,
      [provider, eventId],
    );
    return rows.length > 0;
  }

  async markEventProcessed(provider: string, eventId: string, at: Date): Promise<boolean> {
    const [result] = await this.pool.execute<ResultSetHeader>(
      `INSERT IGNORE INTO ${this.t.events} (provider, event_id, processed_at) VALUES (?, ?, ?)`,
      [provider, eventId, sqlTime(at.toISOString())],
    );
    return result.affectedRows === 1;
  }

  private async one(where: string, params: string[]): Promise<VerificationSession | undefined> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT session_json FROM ${this.t.sessions} WHERE ${where} LIMIT 1`,
      params,
    );
    return rows[0] ? (JSON.parse(text(rows[0].session_json)) as VerificationSession) : undefined;
  }
}
