/**
 * Fictional end-to-end example: a consuming network application checks
 * whether "Jordan Reyes" may enroll "Bluefin Hardware Supply LLC".
 * All people, businesses and identifiers here are made up.
 *
 * Run: npm run example
 */
import {
  AuthorityScopes,
  EvidenceRecorder,
  InMemoryEvidenceStore,
  assessBusinessIdentity,
  assessDelegatedAuthority,
  compareBusinessNames,
  normalizeIdentifier,
  type DelegatedAuthority,
  type IdentityVerificationResult,
} from '@blueolive/sentinel-core';
import { dbnaIdentifierProfile } from '@blueolive/sentinel-profile-dbnalliance';

const store = new InMemoryEvidenceStore(); // swap for a MySQL or custom IEvidenceStore
const recorder = new EvidenceRecorder(store);
const reviewer = { type: 'person' as const, id: 'ops_reviewer_1', displayName: 'Ops Reviewer' };
const participant = { type: 'participant' as const, id: 'participant_bluefin' };
const jordan = { type: 'person' as const, id: 'person_jordan_reyes' };

// 1. Business identity: name + identifier against the evidence, under the
//    DBNAlliance identifier policy profile (Appendix A, v1.2.1). One dated record.
const businessIdentity = assessBusinessIdentity({
  participant,
  claimedName: 'Bluefin Hardware Supply LLC',
  identifier: { scheme: 'us:ein', value: '12-3456789' },
  evidence: [
    {
      reference: { kind: 'document', ref: 'doc://bluefin/irs-ein-letter.pdf', source: 'consumer-upload' },
      statedName: 'BLUEFIN HARDWARE SUPPLY, L.L.C.',
      statedIdentifier: { value: '12-3456789' },
    },
  ],
  reviewer,
  identifierPolicy: dbnaIdentifierProfile,
});
await recorder.record(businessIdentity.record);
const ein = { identifier: businessIdentity.identifier };

// 2. (Lower-level helpers are still available on their own.)
const nameMatch = compareBusinessNames('Bluefin Hardware Supply LLC', 'BLUEFIN HARDWARE SUPPLY, L.L.C.');
const generic = normalizeIdentifier({ scheme: 'US:EIN', value: '12-3456789' });
await recorder.record({
  kind: 'business_identifier',
  subject: participant,
  method: 'automated_rule',
  evidence: [{ kind: 'document', ref: 'doc://bluefin/irs-ein-letter.pdf' }],
  reviewer: { type: 'system', id: 'sentinel' },
  verifiedAt: new Date().toISOString(),
  result: { outcome: generic.valid ? 'passed' : 'failed', findings: generic.findings, data: generic.identifier },
});
await recorder.record({
  kind: 'business_name',
  subject: participant,
  method: 'document_review',
  evidence: [{ kind: 'document', ref: 'doc://bluefin/irs-ein-letter.pdf' }],
  reviewer,
  verifiedAt: new Date().toISOString(),
  result: { outcome: nameMatch === 'mismatch' ? 'failed' : 'passed', findings: [], data: { match: nameMatch } },
});

// 3. Identity: in a real app this comes from an IKYC provider (e.g. the Didit adapter).
const identity: IdentityVerificationResult = {
  provider: 'example-provider',
  providerSessionId: 'sess_demo_0001',
  status: 'completed',
  outcome: 'passed',
  checks: [
    { check: 'document', outcome: 'passed', findings: [] },
    { check: 'liveness', outcome: 'passed', score: 90.1, findings: [] },
    { check: 'face_match', outcome: 'passed', score: 87.5, findings: [] },
  ],
  findings: [],
  completedAt: new Date().toISOString(),
};
await recorder.recordIdentity(identity, jordan);

// 4. Delegated authority: identity alone is not enough. Jordan was authorized
//    by the Managing Member, but the consumer has not attached the letter yet.
const grant: DelegatedAuthority = {
  id: 'auth_demo_0001',
  participant,
  grantor: { type: 'person', id: 'person_ava_lin', name: 'Ava Lin', role: 'Managing Member' },
  grantee: { type: 'person', id: jordan.id, name: 'Jordan Reyes', role: 'Accounts Manager' },
  basis: 'officer',
  scope: [AuthorityScopes.ENROLL_PARTICIPANT],
  validFrom: '2026-01-01T00:00:00Z',
  evidence: [],
  recordedAt: new Date().toISOString(),
  recordedBy: reviewer,
};

const assessment = assessDelegatedAuthority({
  requiredScope: AuthorityScopes.ENROLL_PARTICIPANT,
  participantId: participant.id,
  actorId: jordan.id,
  authorities: [grant],
  actorIdentity: identity,
});
await recorder.record({
  kind: 'delegated_authority',
  subject: participant,
  method: 'automated_rule',
  evidence: grant.evidence,
  reviewer: { type: 'system', id: 'sentinel' },
  verifiedAt: new Date().toISOString(),
  result: { outcome: assessment.outcome, findings: assessment.findings, data: { authorityId: grant.id, actorId: jordan.id } },
});

console.log('Business identity:', businessIdentity.outcome, businessIdentity.findings.map((f) => f.code));
console.log('Identifier (DBNAlliance representation):', ein.identifier);
console.log('Name match:', nameMatch);
console.log('Identity outcome:', identity.outcome);
console.log('Authority outcome:', assessment.outcome, assessment.findings.map((f) => f.code));
console.log('Evidence history for participant:', (await store.listBySubject(participant)).length, 'records');
// The consuming application now decides what to do, e.g. ask for the authorization letter.
