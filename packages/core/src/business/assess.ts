import { outcomeFromFindings, type Actor, type EvidenceReference, type Finding, type Outcome, type SubjectRef } from '../schemas/common.js';
import type { BusinessIdentifier } from '../schemas/business.js';
import type { VerificationMethod } from '../schemas/evidence.js';
import type { NewVerificationRecord } from '../evidence/recorder.js';
import { defaultIdentifierRegistry, type IdentifierSchemeRegistry } from '../identifiers/registry.js';
import type { IdentifierPolicyProfile } from '../identifiers/policy.js';
import { compareBusinessNames, type NameMatch } from './names.js';

/** One piece of evidence the reviewer checked, and what it states. */
export interface BusinessEvidence {
  reference: EvidenceReference;
  /** The business name exactly as it appears on this evidence, if it states one. */
  statedName?: string;
  /** The identifier as it appears on this evidence, if it states one. Scheme defaults to the claimed scheme. */
  statedIdentifier?: { scheme?: string; value: string };
}

export interface BusinessIdentityInput {
  participant: SubjectRef;
  /** Name the participant claims. */
  claimedName: string;
  /** Identifier the participant claims. */
  identifier: { scheme: string; value: string };
  /** Evidence the reviewer checked. An empty list is flagged EVIDENCE_MISSING. */
  evidence: readonly BusinessEvidence[];
  reviewer: Actor;
  /** Default 'document_review'. */
  method?: VerificationMethod;
  /** Default: now. */
  verifiedAt?: string;
  /** Generic identifier validation. Default: built-in registry. */
  identifierRegistry?: IdentifierSchemeRegistry;
  /** Optional network policy (e.g. DBNAlliance). When given, it decides identifier validity. */
  identifierPolicy?: IdentifierPolicyProfile;
}

export interface BusinessIdentityAssessment {
  outcome: Outcome;
  findings: Finding[];
  /** The claimed identifier, normalized (in the policy representation when a policy is given). */
  identifier: BusinessIdentifier;
  nameChecks: { evidenceRef: string; statedName: string; match: NameMatch }[];
  identifierChecks: { evidenceRef: string; stated: BusinessIdentifier; matches: boolean }[];
  /** A dated record ready for EvidenceRecorder.record(). Not stored by this function. */
  record: NewVerificationRecord;
}

const f = (code: string, severity: Finding['severity'], message: string): Finding => ({ code, severity, message });

/**
 * Guides a reviewer's business identity check: is the claimed business name
 * and identifier supported by the evidence they examined?
 *
 * Flags NAME_MISMATCH, IDENTIFIER_INVALID and EVIDENCE_MISSING (plus
 * IDENTIFIER_MISMATCH, NAME_NOT_EVIDENCED and IDENTIFIER_NOT_EVIDENCED), and
 * returns a dated verification record. Sentinel does not decide: the
 * consuming application acts on the outcome and findings.
 */
export function assessBusinessIdentity(input: BusinessIdentityInput): BusinessIdentityAssessment {
  const registry = input.identifierRegistry ?? defaultIdentifierRegistry;
  const findings: Finding[] = [];

  const check = (id: { scheme: string; value: string }) => {
    if (input.identifierPolicy) {
      const r = input.identifierPolicy.evaluate(id);
      return { identifier: r.identifier, valid: r.valid, findings: r.findings };
    }
    const r = registry.normalize(id);
    return { identifier: r.identifier, valid: r.valid, findings: r.findings };
  };

  // 1. Identifier validity (generic, or the given network policy).
  const claimed = check(input.identifier);
  if (!claimed.valid) {
    findings.push(
      f('IDENTIFIER_INVALID', 'critical', `The claimed identifier ${input.identifier.scheme} '${input.identifier.value}' is not valid.`),
    );
  }
  findings.push(...claimed.findings);

  // 2. Evidence availability.
  if (input.evidence.length === 0) {
    findings.push(f('EVIDENCE_MISSING', 'critical', 'No evidence was referenced for the business name and identifier.'));
  }

  // 3. Name against each piece of evidence that states a name.
  const nameChecks = input.evidence
    .filter((e) => e.statedName?.trim())
    .map((e) => ({ evidenceRef: e.reference.ref, statedName: e.statedName!, match: compareBusinessNames(input.claimedName, e.statedName!) }));
  for (const c of nameChecks) {
    if (c.match === 'mismatch') {
      findings.push(f('NAME_MISMATCH', 'critical', `Claimed name '${input.claimedName}' does not match '${c.statedName}' on ${c.evidenceRef}.`));
    } else if (c.match === 'normalized') {
      findings.push(f('NAME_MATCH_NORMALIZED', 'info', `Name matches ${c.evidenceRef} after ignoring case, punctuation and legal suffixes.`));
    }
  }
  if (input.evidence.length > 0 && nameChecks.length === 0) {
    findings.push(f('NAME_NOT_EVIDENCED', 'warning', 'None of the evidence states the business name.'));
  }

  // 4. Identifier against each piece of evidence that states one.
  const identifierChecks = input.evidence
    .filter((e) => e.statedIdentifier?.value?.trim())
    .map((e) => {
      const stated = check({ scheme: e.statedIdentifier!.scheme ?? input.identifier.scheme, value: e.statedIdentifier!.value }).identifier;
      const matches =
        stated.scheme.toUpperCase() === claimed.identifier.scheme.toUpperCase() && stated.value === claimed.identifier.value;
      return { evidenceRef: e.reference.ref, stated, matches };
    });
  for (const c of identifierChecks) {
    if (!c.matches) {
      findings.push(
        f(
          'IDENTIFIER_MISMATCH',
          'critical',
          `Claimed identifier ${claimed.identifier.scheme} ${claimed.identifier.value} does not match ${c.stated.scheme} ${c.stated.value} on ${c.evidenceRef}.`,
        ),
      );
    }
  }
  if (input.evidence.length > 0 && identifierChecks.length === 0) {
    findings.push(f('IDENTIFIER_NOT_EVIDENCED', 'warning', 'None of the evidence states the business identifier.'));
  }

  const outcome = outcomeFromFindings(findings);
  const record: NewVerificationRecord = {
    kind: 'business_identity',
    subject: input.participant,
    method: input.method ?? 'document_review',
    evidence: input.evidence.map((e) => e.reference),
    reviewer: input.reviewer,
    verifiedAt: input.verifiedAt ?? new Date().toISOString(),
    result: {
      outcome,
      findings,
      data: {
        claimedName: input.claimedName,
        identifier: claimed.identifier,
        nameChecks,
        identifierChecks,
        ...(input.identifierPolicy && {
          identifierPolicy: { id: input.identifierPolicy.id, version: input.identifierPolicy.version },
        }),
      },
    },
  };

  return { outcome, findings, identifier: claimed.identifier, nameChecks, identifierChecks, record };
}
