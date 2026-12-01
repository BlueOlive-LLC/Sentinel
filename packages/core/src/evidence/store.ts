import type { SubjectRef } from '../schemas/common.js';
import type { VerificationKind, VerificationRecord } from '../schemas/evidence.js';

export interface ListRecordsOptions {
  kind?: VerificationKind;
}

/**
 * Storage for verification records. Records are append-only: implementations
 * must reject an id that already exists and must never update or delete in
 * normal operation. Storage is pluggable; MySQL and in-memory adapters ship
 * first.
 */
export interface IEvidenceStore {
  append(record: VerificationRecord): Promise<void>;
  get(id: string): Promise<VerificationRecord | undefined>;
  /** All records for a subject, oldest first, including superseded ones. */
  listBySubject(subject: SubjectRef, options?: ListRecordsOptions): Promise<VerificationRecord[]>;
}

export class DuplicateRecordError extends Error {
  constructor(id: string) {
    super(`Verification record '${id}' already exists; records are append-only.`);
    this.name = 'DuplicateRecordError';
  }
}

/** Reference store for tests, examples and prototypes. Not durable. */
export class InMemoryEvidenceStore implements IEvidenceStore {
  private readonly records: VerificationRecord[] = [];

  async append(record: VerificationRecord): Promise<void> {
    if (this.records.some((r) => r.id === record.id)) throw new DuplicateRecordError(record.id);
    this.records.push(structuredClone(record));
  }

  async get(id: string): Promise<VerificationRecord | undefined> {
    const r = this.records.find((x) => x.id === id);
    return r && structuredClone(r);
  }

  async listBySubject(subject: SubjectRef, options: ListRecordsOptions = {}): Promise<VerificationRecord[]> {
    return this.records
      .filter((r) => r.subject.type === subject.type && r.subject.id === subject.id)
      .filter((r) => !options.kind || r.kind === options.kind)
      .map((r) => structuredClone(r));
  }
}

/** The current view: records not superseded by a later record. */
export function currentRecords(records: readonly VerificationRecord[]): VerificationRecord[] {
  const superseded = new Set(records.map((r) => r.supersedes).filter(Boolean));
  return records.filter((r) => !superseded.has(r.id));
}
