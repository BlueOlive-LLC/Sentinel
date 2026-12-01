import { outcomeFromFindings, type Finding, type Outcome } from '../schemas/common.js';
import type { ConsentRecord, DelegatedAuthority } from '../schemas/authority.js';
import type { IdentityVerificationResult } from '../schemas/identity.js';

export interface AuthorityAssessmentInput {
  /** The action being attempted, e.g. AuthorityScopes.ENROLL_PARTICIPANT. */
  requiredScope: string;
  /** The participant the action is for (consumer's id). */
  participantId: string;
  /** The person or organization attempting the action (consumer's id). */
  actorId: string;
  /** Authority records the consumer holds for this participant. */
  authorities: readonly DelegatedAuthority[];
  /** Identity result of the acting person, if they have been verified. */
  actorIdentity?: IdentityVerificationResult;
  /** Consent records to check, when `requiredConsentPurpose` is set. */
  consents?: readonly ConsentRecord[];
  requiredConsentPurpose?: string;
  /** Evaluation time. Defaults to now. */
  at?: Date;
}

export interface AuthorityAssessment {
  outcome: Outcome;
  findings: Finding[];
  /** The authority record that was relied on, if any. */
  authorityId?: string;
}

const finding = (code: string, severity: Finding['severity'], message: string): Finding => ({ code, severity, message });

/**
 * Assess whether an actor holds delegated authority for an action.
 *
 * Identity and authority are separate questions: a person who passed identity
 * verification can still lack authority, so a passed identity result alone
 * never produces a passed assessment. The consuming application makes the
 * final decision; this function only reports findings.
 */
export function assessDelegatedAuthority(input: AuthorityAssessmentInput): AuthorityAssessment {
  const at = input.at ?? new Date();
  const findings: Finding[] = [];

  const candidates = input.authorities.filter(
    (a) => a.participant.id === input.participantId && a.grantee.id === input.actorId,
  );

  const active = candidates.filter(
    (a) =>
      !a.revokedAt &&
      new Date(a.validFrom) <= at &&
      (!a.validUntil || new Date(a.validUntil) > at),
  );

  const covering = active.filter((a) => a.scope.includes(input.requiredScope));
  const withEvidence = covering.filter((a) => a.evidence.length > 0);
  const chosen = withEvidence[0] ?? covering[0];

  if (candidates.length === 0) {
    findings.push(
      finding('AUTHORITY_NOT_RECORDED', 'critical', 'No delegated authority is recorded for this actor and participant.'),
    );
  } else if (active.length === 0) {
    const revoked = candidates.some((a) => a.revokedAt);
    findings.push(
      revoked
        ? finding('AUTHORITY_REVOKED', 'critical', 'The recorded authority has been revoked.')
        : finding('AUTHORITY_NOT_VALID_AT_TIME', 'critical', 'The recorded authority is expired or not yet valid.'),
    );
  } else if (!chosen) {
    findings.push(
      finding('AUTHORITY_SCOPE_INSUFFICIENT', 'critical', `No active authority covers scope '${input.requiredScope}'.`),
    );
  } else {
    if (chosen.evidence.length === 0) {
      findings.push(
        finding('AUTHORITY_EVIDENCE_MISSING', 'critical', 'The authority record has no supporting evidence.'),
      );
    }
    if (chosen.grantor.id && chosen.grantor.id === chosen.grantee.id) {
      findings.push(
        finding('AUTHORITY_SELF_GRANTED', 'warning', 'The grantee authorized themselves; confirm their role independently.'),
      );
    }
  }

  if (!input.actorIdentity) {
    findings.push(finding('ACTOR_IDENTITY_NOT_VERIFIED', 'warning', 'The acting person has no identity verification result.'));
  } else if (input.actorIdentity.outcome !== 'passed') {
    findings.push(
      finding(
        'ACTOR_IDENTITY_NOT_PASSED',
        input.actorIdentity.outcome === 'failed' ? 'critical' : 'warning',
        `The acting person's identity verification is '${input.actorIdentity.outcome}'.`,
      ),
    );
  }

  if (input.requiredConsentPurpose) {
    const consents = (input.consents ?? []).filter(
      (c) => c.subject.id === input.participantId && c.purpose === input.requiredConsentPurpose,
    );
    const current = consents.filter((c) => !c.withdrawnAt && new Date(c.givenAt) <= at);
    if (current.length === 0) {
      findings.push(
        consents.length > 0
          ? finding('CONSENT_WITHDRAWN', 'critical', `Consent for '${input.requiredConsentPurpose}' was withdrawn.`)
          : finding('CONSENT_MISSING', 'critical', `No consent recorded for '${input.requiredConsentPurpose}'.`),
      );
    } else if (current.every((c) => c.evidence.length === 0)) {
      findings.push(
        finding('CONSENT_EVIDENCE_MISSING', 'warning', `Consent for '${input.requiredConsentPurpose}' has no evidence reference.`),
      );
    }
  }

  return { outcome: outcomeFromFindings(findings), findings, authorityId: chosen?.id };
}
