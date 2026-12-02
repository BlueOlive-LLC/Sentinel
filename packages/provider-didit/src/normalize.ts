// Maps Didit v3 decision payloads to Sentinel's provider-neutral result.
// See the disclaimer in didit.provider.ts: Didit is an example provider only.
import type { Finding, IdentityCheck, IdentityVerificationResult, KycSessionStatus, Outcome } from '@blueolive/sentinel-core';

type Json = Record<string, unknown>;

const STATUS: Record<string, { status: KycSessionStatus; outcome: Outcome }> = {
  'not started': { status: 'pending', outcome: 'pending' },
  'in progress': { status: 'in_progress', outcome: 'pending' },
  'awaiting user': { status: 'in_progress', outcome: 'pending' },
  'in review': { status: 'in_review', outcome: 'inconclusive' },
  approved: { status: 'completed', outcome: 'passed' },
  declined: { status: 'completed', outcome: 'failed' },
  resubmitted: { status: 'resubmission_required', outcome: 'pending' },
  expired: { status: 'expired', outcome: 'inconclusive' },
  'kyc expired': { status: 'expired', outcome: 'inconclusive' },
  abandoned: { status: 'abandoned', outcome: 'inconclusive' },
};

/** Didit session status string -> Sentinel status and outcome. Case-insensitive. */
export function normalizeStatus(raw: unknown): { status: KycSessionStatus; outcome: Outcome; known: boolean } {
  const hit = typeof raw === 'string' ? STATUS[raw.trim().toLowerCase()] : undefined;
  return hit ? { ...hit, known: true } : { status: 'in_review', outcome: 'inconclusive', known: false };
}

const featureOutcome = (raw: unknown): Outcome => {
  switch (typeof raw === 'string' ? raw.trim().toLowerCase() : '') {
    case 'approved':
      return 'passed';
    case 'declined':
      return 'failed';
    case 'in review':
      return 'inconclusive';
    default:
      return 'pending';
  }
};

const SEVERITY: Record<string, Finding['severity']> = { error: 'critical', warning: 'warning', information: 'info', info: 'info' };

const findingsFrom = (item: Json | undefined): Finding[] => {
  const warnings = Array.isArray(item?.warnings) ? (item!.warnings as unknown[]) : [];
  return warnings
    .filter((w): w is Json => typeof w === 'object' && w !== null)
    .map((w) => {
      const risk = String(w.risk ?? w.code ?? 'UNSPECIFIED').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
      return {
        code: `DIDIT_${risk || 'UNSPECIFIED'}`,
        severity: SEVERITY[String(w.log_type ?? '').toLowerCase()] ?? 'warning',
        message: String(w.long_description ?? w.short_description ?? w.risk ?? 'Provider warning'),
      };
    });
};

/** v3 uses plural arrays (id_verifications[]); v2 used singular objects (id_verification). */
const firstFeature = (d: Json, plural: string, singular: string): Json | undefined => {
  const list = d[plural];
  if (Array.isArray(list)) {
    const items = list.filter((x): x is Json => typeof x === 'object' && x !== null);
    // Prefer the latest attempt if several exist (e.g. after a resubmission).
    return items.at(-1);
  }
  const one = d[singular];
  return typeof one === 'object' && one !== null ? (one as Json) : undefined;
};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function normalizeDecision(decision: Json, providerSessionId: string): IdentityVerificationResult {
  const session = normalizeStatus(decision.status);
  const findings: Finding[] = [];
  if (!session.known) {
    findings.push({
      code: 'PROVIDER_STATUS_UNKNOWN',
      severity: 'warning',
      message: `Unrecognized Didit status '${String(decision.status)}'; treated as in review.`,
    });
  }

  const id = firstFeature(decision, 'id_verifications', 'id_verification');
  const liveness = firstFeature(decision, 'liveness_checks', 'liveness');
  const face = firstFeature(decision, 'face_matches', 'face_match');

  const checks: IdentityCheck[] = [];
  if (id) checks.push({ check: 'document', outcome: featureOutcome(id.status), findings: findingsFrom(id) });
  if (liveness) {
    checks.push({ check: 'liveness', outcome: featureOutcome(liveness.status), score: num(liveness.score), findings: findingsFrom(liveness) });
  }
  if (face) {
    checks.push({ check: 'face_match', outcome: featureOutcome(face.status), score: num(face.score), findings: findingsFrom(face) });
  }

  const docNumber = str(id?.document_number);
  const country = str(id?.issuing_state);
  const person = id
    ? Object.fromEntries(
        Object.entries({
          firstName: str(id.first_name),
          lastName: str(id.last_name),
          dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(String(id.date_of_birth)) ? String(id.date_of_birth) : undefined,
          documentType: str(id.document_type),
          documentCountry: country && /^[A-Z]{3}$/.test(country) ? country : undefined,
          documentNumberLast4: docNumber ? docNumber.slice(-4) : undefined,
        }).filter(([, v]) => v !== undefined),
      )
    : undefined;

  const result: IdentityVerificationResult = {
    provider: 'didit',
    providerSessionId: str(decision.session_id) ?? providerSessionId,
    status: session.status,
    outcome: session.outcome,
    checks,
    findings,
  };
  if (person && Object.keys(person).length) result.person = person;
  if (session.status === 'completed' || session.status === 'in_review') {
    // Real sandbox responses (checked 2026-12-01) carry the decision time in decision_trace.decided_at.
    const trace = typeof decision.decision_trace === 'object' && decision.decision_trace !== null ? (decision.decision_trace as Json) : {};
    const completed = str(trace.decided_at) ?? str(decision.updated_at) ?? str(decision.completed_at);
    if (completed && !Number.isNaN(Date.parse(completed))) result.completedAt = new Date(completed).toISOString();
  }
  return result;
}
