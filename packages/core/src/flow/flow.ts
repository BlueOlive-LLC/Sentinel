import type { Actor, Finding } from '../schemas/common.js';
import type { IdentityCheckName, IdentityVerificationResult } from '../schemas/identity.js';
import type { VerificationRecord } from '../schemas/evidence.js';
import type { CreateKycSessionInput, IKYC, KycWebhookRequest } from '../kyc/IKYC.js';
import { DuplicateRecordError, type IEvidenceStore } from '../evidence/store.js';
import { EvidenceRecorder } from '../evidence/recorder.js';
import {
  VersionConflictError,
  type IVerificationSessionStore,
  type VerificationSession,
  type VerificationSessionStatus,
} from './session.js';
import { generateLinkToken, hashLinkToken, isWellFormedLinkToken } from './tokens.js';

export interface KycFlowOptions {
  provider: IKYC;
  sessions: IVerificationSessionStore;
  evidence: IEvidenceStore;
  /**
   * Public base URL where the consuming app serves verification links. The
   * token is appended as a path segment: `${linkBaseUrl}/${token}`.
   */
  linkBaseUrl: string;
  /** Link lifetime. Default 24 hours. */
  linkTtlSeconds?: number;
  /** Checks a completed, passed result must contain. Default: document, liveness, face_match. */
  requiredChecks?: readonly IdentityCheckName[];
  /**
   * Called after a verification's status or outcome changes and the change is
   * stored. Delivery is at-least-once: if it throws, it is retried on the next
   * webhook or refresh for that verification, so make it idempotent.
   */
  onResult?: (event: VerificationResultEvent) => void | Promise<void>;
  now?: () => Date;
  newId?: () => string;
}

export interface CreateVerificationInput {
  /** The consuming application's own id for the person or applicant. */
  externalReference: string;
  /** Where the provider sends the person when they finish. */
  returnUrl?: string;
  locale?: string;
  expectedDetails?: CreateKycSessionInput['expectedDetails'];
  metadata?: Record<string, string>;
  /** Override the default link lifetime for this verification. */
  linkTtlSeconds?: number;
}

/** What the consuming application sees. Never includes the link token or its hash. */
export interface VerificationView {
  id: string;
  externalReference: string;
  provider: string;
  status: VerificationSessionStatus;
  outcome: IdentityVerificationResult['outcome'];
  linkExpiresAt: string;
  linkFirstOpenedAt?: string;
  result?: IdentityVerificationResult;
  evidenceRecordId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedVerification {
  verification: VerificationView;
  /** Unique, unguessable, expiring link for the end user. Returned only once. */
  url: string;
  expiresAt: string;
}

export type LinkResolution =
  | { kind: 'redirect'; url: string; verificationId: string }
  | { kind: 'invalid' }
  | { kind: 'expired'; verificationId: string; returnUrl?: string }
  | { kind: 'already_submitted'; verificationId: string; status: VerificationSessionStatus; returnUrl?: string };

export type WebhookHandlingResult =
  | { status: 'processed'; verificationId: string; changed: boolean }
  | { status: 'duplicate'; eventId: string }
  | { status: 'ignored'; reason: 'unknown_session'; eventId: string }
  /** Authentic, but not a session status event (e.g. a provider "test event"). Acknowledge with 2xx. */
  | { status: 'ignored'; reason: 'unsupported_event' }
  | { status: 'rejected'; reason: 'invalid_signature' };

export interface VerificationResultEvent {
  verification: VerificationView;
  previousStatus: VerificationSessionStatus;
  evidenceRecord?: VerificationRecord;
}

const SUBMITTED: readonly VerificationSessionStatus[] = ['completed', 'in_review'];
const CLOSED: readonly VerificationSessionStatus[] = ['expired', 'abandoned'];
const EVIDENCE_STATUSES: readonly VerificationSessionStatus[] = [
  'completed',
  'in_review',
  'resubmission_required',
  'expired',
  'abandoned',
];

type StoredSession = VerificationSession;

/**
 * End-to-end KYC verification flow, independent of provider, storage, web
 * framework and network:
 *
 *  1. createVerification()   consuming app -> link for the end user
 *  2. openVerificationLink() end user opens the link -> redirect to the provider
 *  3. handleWebhook()        provider -> normalized result + evidence record
 *  4. getVerification()      consuming app reads the normalized result
 */
export class KycVerificationFlow {
  private readonly provider: IKYC;
  private readonly sessions: IVerificationSessionStore;
  private readonly evidence: IEvidenceStore;
  private readonly recorder: EvidenceRecorder;
  private readonly linkBaseUrl: string;
  private readonly linkTtlSeconds: number;
  private readonly requiredChecks: readonly IdentityCheckName[];
  private readonly onResult?: KycFlowOptions['onResult'];
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(options: KycFlowOptions) {
    this.provider = options.provider;
    this.sessions = options.sessions;
    this.evidence = options.evidence;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    this.recorder = new EvidenceRecorder(options.evidence, { now: this.now });
    this.linkBaseUrl = options.linkBaseUrl.replace(/\/+$/, '');
    this.linkTtlSeconds = options.linkTtlSeconds ?? 24 * 60 * 60;
    this.requiredChecks = options.requiredChecks ?? ['document', 'liveness', 'face_match'];
    this.onResult = options.onResult;
    new URL(this.linkBaseUrl); // fail fast on a bad base URL
  }

  /** 1. Start a verification for one of the consuming app's people. */
  async createVerification(input: CreateVerificationInput): Promise<CreatedVerification> {
    if (!input.externalReference?.trim()) throw new Error('externalReference is required.');
    const ttl = input.linkTtlSeconds ?? this.linkTtlSeconds;
    if (!(ttl > 0)) throw new Error('linkTtlSeconds must be positive.');

    const token = generateLinkToken();
    const now = this.now();
    const session: StoredSession = {
      id: this.newId(),
      externalReference: input.externalReference,
      subject: { type: 'person', id: input.externalReference },
      provider: this.provider.name,
      status: 'created',
      outcome: 'pending',
      linkTokenHash: await hashLinkToken(token),
      linkExpiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
      returnUrl: input.returnUrl,
      metadata: input.metadata,
      locale: input.locale,
      expectedDetails: input.expectedDetails,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      version: 1,
    };
    await this.sessions.create(session);
    return {
      verification: toView(session),
      url: `${this.linkBaseUrl}/${token}`,
      expiresAt: session.linkExpiresAt,
    };
  }

  /**
   * 2. The end user opened their link. Returns where to send them. The
   * provider session is created on first open and reused afterwards, so a
   * refresh or a switch of device continues the same verification.
   */
  async openVerificationLink(token: string): Promise<LinkResolution> {
    if (!isWellFormedLinkToken(token)) return { kind: 'invalid' };
    let session = (await this.sessions.getByLinkTokenHash(await hashLinkToken(token))) as StoredSession | undefined;
    if (!session) return { kind: 'invalid' };

    for (let attempt = 0; attempt < 3; attempt++) {
      if (SUBMITTED.includes(session.status)) {
        return { kind: 'already_submitted', verificationId: session.id, status: session.status, returnUrl: session.returnUrl };
      }
      if (CLOSED.includes(session.status) || this.now() >= new Date(session.linkExpiresAt)) {
        return { kind: 'expired', verificationId: session.id, returnUrl: session.returnUrl };
      }
      if (session.providerUrl) {
        if (!session.linkFirstOpenedAt) await this.tryUpdate(session, { linkFirstOpenedAt: this.now().toISOString() });
        return { kind: 'redirect', url: session.providerUrl, verificationId: session.id };
      }

      const created = await this.provider.createSession({
        referenceId: session.id,
        returnUrl: session.returnUrl,
        locale: session.locale,
        expectedDetails: session.expectedDetails,
        metadata: { ...session.metadata, externalReference: session.externalReference },
      });
      const updated = await this.tryUpdate(session, {
        providerSessionId: created.providerSessionId,
        providerUrl: created.url,
        status: created.status === 'pending' ? 'pending' : created.status,
        linkFirstOpenedAt: session.linkFirstOpenedAt ?? this.now().toISOString(),
      });
      if (updated) return { kind: 'redirect', url: created.url, verificationId: session.id };
      // Another request opened the link at the same time; use what it stored.
      session = (await this.sessions.get(session.id)) as StoredSession;
    }
    throw new VersionConflictError(session.id);
  }

  /**
   * 3. Handle a provider webhook. Pass the exact raw body. Respond 2xx for
   * every result except 'rejected' so the provider stops retrying.
   *
   * The webhook is used only as a signal: the current result is always
   * re-fetched from the provider, which makes out-of-order and duplicate
   * deliveries harmless.
   */
  async handleWebhook(request: KycWebhookRequest): Promise<WebhookHandlingResult> {
    let valid = false;
    try {
      valid = await this.provider.verifyWebhook(request);
    } catch {
      valid = false;
    }
    if (!valid) return { status: 'rejected', reason: 'invalid_signature' };

    let event;
    try {
      event = this.provider.parseWebhook(request);
    } catch {
      // The signature is valid, so this did come from the provider: acknowledge it so it is not retried.
      return { status: 'ignored', reason: 'unsupported_event' };
    }

    if (await this.sessions.hasProcessedEvent(this.provider.name, event.eventId)) {
      return { status: 'duplicate', eventId: event.eventId };
    }

    let session = await this.sessions.getByProviderSessionId(this.provider.name, event.providerSessionId);
    if (!session && event.referenceId) {
      const byRef = await this.sessions.get(event.referenceId);
      if (byRef && byRef.provider === this.provider.name) session = byRef;
    }
    if (!session) {
      await this.sessions.markEventProcessed(this.provider.name, event.eventId, this.now());
      return { status: 'ignored', reason: 'unknown_session', eventId: event.eventId };
    }

    if (!session.providerSessionId) {
      // The webhook arrived before our own update stored the provider session id.
      await this.tryUpdate(session as StoredSession, { providerSessionId: event.providerSessionId });
    }

    const changed = await this.refreshVerification(session.id, event.providerSessionId);
    const firstTime = await this.sessions.markEventProcessed(this.provider.name, event.eventId, this.now());
    if (!firstTime) return { status: 'duplicate', eventId: event.eventId };
    return { status: 'processed', verificationId: session.id, changed };
  }

  /**
   * Fetch the latest result from the provider and apply it. Use as a polling
   * fallback when webhooks cannot reach you. Returns true if anything changed.
   */
  async refreshVerification(id: string, providerSessionIdHint?: string): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const session = (await this.sessions.get(id)) as StoredSession | undefined;
      if (!session) throw new Error(`Unknown verification '${id}'.`);
      const providerSessionId = session.providerSessionId ?? providerSessionIdHint;
      if (!providerSessionId) return false; // link not opened yet; nothing to fetch

      const result = this.enforceRequiredChecks(await this.provider.getResult(providerSessionId));
      try {
        return await this.applyResult(session, { ...result, providerSessionId });
      } catch (err) {
        if (err instanceof VersionConflictError) continue;
        throw err;
      }
    }
    throw new VersionConflictError(id);
  }

  /** 4. Read a verification's current state and normalized result. */
  async getVerification(id: string): Promise<VerificationView | undefined> {
    const s = await this.sessions.get(id);
    return s && toView(s);
  }

  /** All verifications for one of the consuming app's references, newest first. */
  async listVerifications(externalReference: string): Promise<VerificationView[]> {
    return (await this.sessions.listByExternalReference(externalReference)).map(toView);
  }

  /** Full, append-only evidence history for a verification's subject. */
  async getEvidenceHistory(id: string): Promise<VerificationRecord[]> {
    const s = await this.sessions.get(id);
    if (!s) return [];
    return (await this.evidence.listBySubject(s.subject, { kind: 'identity' })).filter((r) =>
      r.id.startsWith(`${s.id}.`),
    );
  }

  /**
   * Ask the provider to erase personal data, and drop extracted personal
   * details from the session. Evidence records keep only check outcomes and
   * are not changed.
   */
  async erasePersonalData(id: string): Promise<void> {
    const session = (await this.sessions.get(id)) as StoredSession | undefined;
    if (!session) throw new Error(`Unknown verification '${id}'.`);
    if (session.providerSessionId) await this.provider.deleteSessionData(session.providerSessionId);
    const result = session.result ? { ...session.result, person: undefined } : undefined;
    const ok = await this.tryUpdate(session, { result, expectedDetails: undefined });
    if (!ok) throw new VersionConflictError(id);
  }

  // ---------------------------------------------------------------------------

  private enforceRequiredChecks(result: IdentityVerificationResult): IdentityVerificationResult {
    if (result.status !== 'completed' || result.outcome !== 'passed') return result;
    const findings: Finding[] = [];
    for (const name of this.requiredChecks) {
      const check = result.checks.find((c) => c.check === name);
      if (!check) {
        findings.push({
          code: 'REQUIRED_CHECK_MISSING',
          severity: 'critical',
          message: `The provider approved the session without a '${name}' check. Check the provider workflow configuration.`,
        });
      } else if (check.outcome === 'failed') {
        findings.push({
          code: 'REQUIRED_CHECK_FAILED',
          severity: 'critical',
          message: `The provider approved the session although the '${name}' check failed.`,
        });
      } else if (check.outcome !== 'passed') {
        // e.g. a human reviewer approved the session while the check itself stayed "in review".
        findings.push({
          code: 'REQUIRED_CHECK_RESOLVED_BY_REVIEW',
          severity: 'info',
          message: `The '${name}' check was '${check.outcome}'; the session was approved at session level, likely by manual review.`,
        });
      }
    }
    if (findings.length === 0) return result;
    const critical = findings.some((f) => f.severity === 'critical');
    return { ...result, outcome: critical ? 'failed' : 'passed', findings: [...result.findings, ...findings] };
  }

  private async applyResult(session: StoredSession, result: IdentityVerificationResult): Promise<boolean> {
    const decisionChanged = session.status !== result.status || session.outcome !== result.outcome;
    const resultChanged = JSON.stringify(session.result) !== JSON.stringify(result);

    if (!decisionChanged && !resultChanged) {
      if (session.notificationPending) await this.notify(session, session.status);
      return false;
    }

    const nextVersion = session.version + 1;
    let evidenceRecord: VerificationRecord | undefined;
    if (decisionChanged && EVIDENCE_STATUSES.includes(result.status)) {
      evidenceRecord = await this.writeEvidence(session, result, nextVersion);
    }

    const next: StoredSession = {
      ...session,
      status: result.status,
      outcome: result.outcome,
      providerSessionId: session.providerSessionId ?? result.providerSessionId,
      result,
      latestEvidenceRecordId: evidenceRecord?.id ?? session.latestEvidenceRecordId,
      notificationPending: decisionChanged || session.notificationPending,
      updatedAt: this.now().toISOString(),
      version: nextVersion,
    };
    await this.sessions.update(next, session.version);

    if (next.notificationPending) await this.notify(next, session.status, evidenceRecord);
    return true;
  }

  /** Evidence ids are deterministic per session version, so a retried write is a no-op. */
  private async writeEvidence(
    session: StoredSession,
    result: IdentityVerificationResult,
    version: number,
  ): Promise<VerificationRecord> {
    const id = `${session.id}.${version}`;
    const reviewer: Actor = { type: 'provider', id: result.provider };
    try {
      const rec = await this.recorder.record({
        id,
        kind: 'identity',
        subject: session.subject,
        method: 'kyc_provider',
        provider: result.provider,
        evidence: [{ kind: 'provider_session', ref: result.providerSessionId, source: result.provider }],
        reviewer,
        verifiedAt: result.completedAt ?? this.now().toISOString(),
        result: {
          outcome: result.outcome,
          findings: result.findings,
          data: { verificationId: session.id, status: result.status, checks: result.checks },
        },
        supersedes: session.latestEvidenceRecordId,
      });
      return rec;
    } catch (err) {
      if (err instanceof DuplicateRecordError) return (await this.evidence.get(id))!;
      throw err;
    }
  }

  private async notify(session: StoredSession, previousStatus: VerificationSessionStatus, evidenceRecord?: VerificationRecord) {
    if (!this.onResult) {
      if (session.notificationPending) await this.tryUpdate(session, { notificationPending: false });
      return;
    }
    const record =
      evidenceRecord ?? (session.latestEvidenceRecordId ? await this.evidence.get(session.latestEvidenceRecordId) : undefined);
    await this.onResult({ verification: toView(session), previousStatus, evidenceRecord: record });
    await this.tryUpdate(session, { notificationPending: false });
  }

  /** Apply a patch with optimistic locking. Returns false on a concurrent change. */
  private async tryUpdate(session: StoredSession, patch: Partial<StoredSession>): Promise<boolean> {
    const next: StoredSession = { ...session, ...patch, updatedAt: this.now().toISOString(), version: session.version + 1 };
    try {
      await this.sessions.update(next, session.version);
      Object.assign(session, next);
      return true;
    } catch (err) {
      if (err instanceof VersionConflictError) return false;
      throw err;
    }
  }
}

function toView(s: VerificationSession): VerificationView {
  return {
    id: s.id,
    externalReference: s.externalReference,
    provider: s.provider,
    status: s.status,
    outcome: s.outcome,
    linkExpiresAt: s.linkExpiresAt,
    linkFirstOpenedAt: s.linkFirstOpenedAt,
    result: s.result,
    evidenceRecordId: s.latestEvidenceRecordId,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}
