import { SCHEMA_VERSION, type Actor, type SubjectRef } from '../schemas/common.js';
import type { IdentityVerificationResult } from '../schemas/identity.js';
import { VerificationRecord } from '../schemas/evidence.js';
import type { IEvidenceStore } from './store.js';

export type NewVerificationRecord = Omit<VerificationRecord, 'schemaVersion' | 'id' | 'recordedAt'> & {
  id?: string;
};

export interface RecorderOptions {
  now?: () => Date;
  newId?: () => string;
}

/** Validates records against the schema and appends them to a store. */
export class EvidenceRecorder {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly store: IEvidenceStore,
    options: RecorderOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID());
  }

  async record(input: NewVerificationRecord): Promise<VerificationRecord> {
    if (input.supersedes && !(await this.store.get(input.supersedes))) {
      throw new Error(`Cannot supersede unknown record '${input.supersedes}'.`);
    }
    const record = VerificationRecord.parse({
      ...input,
      schemaVersion: SCHEMA_VERSION,
      id: input.id ?? this.newId(),
      recordedAt: this.now().toISOString(),
    });
    await this.store.append(record);
    return record;
  }

  /** Record a normalized identity result as evidence for a person. */
  recordIdentity(result: IdentityVerificationResult, person: SubjectRef, reviewer?: Actor) {
    return this.record({
      kind: 'identity',
      subject: person,
      method: 'kyc_provider',
      provider: result.provider,
      evidence: [{ kind: 'provider_session', ref: result.providerSessionId, source: result.provider }],
      reviewer: reviewer ?? { type: 'provider', id: result.provider },
      verifiedAt: result.completedAt ?? this.now().toISOString(),
      result: {
        outcome: result.outcome,
        findings: result.findings,
        data: { status: result.status, checks: result.checks },
      },
    });
  }
}
