import type { Outcome, SubjectRef } from '../schemas/common.js';
import type { IdentityVerificationResult, KycSessionStatus } from '../schemas/identity.js';

/** 'created' = link issued, provider session not started yet. */
export type VerificationSessionStatus = 'created' | KycSessionStatus;

/**
 * Operational state of one KYC verification started by a consuming app.
 * Unlike evidence records, sessions are mutable, guarded by `version`.
 */
export interface VerificationSession {
  id: string;
  /** The consuming application's own reference (e.g. its user or applicant id). */
  externalReference: string;
  subject: SubjectRef;
  provider: string;
  providerSessionId?: string;
  /** Provider's hosted URL. Never handed out directly; users go through the Sentinel link. */
  providerUrl?: string;
  status: VerificationSessionStatus;
  outcome: Outcome;
  /** SHA-256 (hex) of the link token. The token itself is never stored. */
  linkTokenHash: string;
  linkExpiresAt: string;
  linkFirstOpenedAt?: string;
  returnUrl?: string;
  metadata?: Record<string, string>;
  locale?: string;
  /** Details for the provider to compare with the document. Cleared by erasePersonalData. */
  expectedDetails?: { firstName?: string; lastName?: string; dateOfBirth?: string };
  /** A status change whose onResult callback has not completed yet. */
  notificationPending?: boolean;
  /** Latest normalized result from the provider. */
  result?: IdentityVerificationResult;
  /** Id of the latest evidence record written for this session. */
  latestEvidenceRecordId?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export class VersionConflictError extends Error {
  constructor(id: string) {
    super(`Verification session '${id}' was changed concurrently.`);
    this.name = 'VersionConflictError';
  }
}

/** Storage for verification sessions and processed webhook events. Pluggable. */
export interface IVerificationSessionStore {
  create(session: VerificationSession): Promise<void>;
  get(id: string): Promise<VerificationSession | undefined>;
  getByLinkTokenHash(hash: string): Promise<VerificationSession | undefined>;
  getByProviderSessionId(provider: string, providerSessionId: string): Promise<VerificationSession | undefined>;
  /** Newest first. */
  listByExternalReference(externalReference: string): Promise<VerificationSession[]>;
  /**
   * Replace the session if its stored version equals `expectedVersion`.
   * The stored version becomes `session.version`. Throws VersionConflictError otherwise.
   */
  update(session: VerificationSession, expectedVersion: number): Promise<void>;
  hasProcessedEvent(provider: string, eventId: string): Promise<boolean>;
  /** Returns false if the event was already marked. */
  markEventProcessed(provider: string, eventId: string, at: Date): Promise<boolean>;
}

/** Reference store for tests, examples and prototypes. Not durable. */
export class InMemoryVerificationSessionStore implements IVerificationSessionStore {
  private readonly sessions = new Map<string, VerificationSession>();
  private readonly events = new Set<string>();

  async create(session: VerificationSession): Promise<void> {
    if (this.sessions.has(session.id)) throw new Error(`Verification session '${session.id}' already exists.`);
    for (const s of this.sessions.values()) {
      if (s.linkTokenHash === session.linkTokenHash) throw new Error('Link token hash collision.');
    }
    this.sessions.set(session.id, structuredClone(session));
  }

  async get(id: string) {
    const s = this.sessions.get(id);
    return s && structuredClone(s);
  }

  async getByLinkTokenHash(hash: string) {
    for (const s of this.sessions.values()) if (s.linkTokenHash === hash) return structuredClone(s);
    return undefined;
  }

  async getByProviderSessionId(provider: string, providerSessionId: string) {
    for (const s of this.sessions.values()) {
      if (s.provider === provider && s.providerSessionId === providerSessionId) return structuredClone(s);
    }
    return undefined;
  }

  async listByExternalReference(externalReference: string) {
    return [...this.sessions.values()]
      .filter((s) => s.externalReference === externalReference)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => structuredClone(s));
  }

  async update(session: VerificationSession, expectedVersion: number) {
    const current = this.sessions.get(session.id);
    if (!current || current.version !== expectedVersion) throw new VersionConflictError(session.id);
    this.sessions.set(session.id, structuredClone(session));
  }

  async hasProcessedEvent(provider: string, eventId: string) {
    return this.events.has(`${provider}\u0000${eventId}`);
  }

  async markEventProcessed(provider: string, eventId: string) {
    const key = `${provider}\u0000${eventId}`;
    if (this.events.has(key)) return false;
    this.events.add(key);
    return true;
  }
}
