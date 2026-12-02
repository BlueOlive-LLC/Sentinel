// Fictional people and businesses only.
import { AuthorityScopes, type ConsentRecord, type DelegatedAuthority, type IdentityVerificationResult } from '@blueolive/sentinel-core';

export const passedIdentity: IdentityVerificationResult = {
  provider: 'example-provider',
  providerSessionId: 'sess_0001',
  status: 'completed',
  outcome: 'passed',
  checks: [
    { check: 'document', outcome: 'passed', findings: [] },
    { check: 'liveness', outcome: 'passed', score: 91.2, findings: [] },
    { check: 'face_match', outcome: 'passed', score: 88.4, findings: [] },
  ],
  person: { firstName: 'Jordan', lastName: 'Reyes', documentCountry: 'USA', documentNumberLast4: '0420' },
  findings: [],
  completedAt: '2026-11-20T15:04:05Z',
};

export const authority = (overrides: Partial<DelegatedAuthority> = {}): DelegatedAuthority => ({
  id: 'auth_0001',
  participant: { type: 'participant', id: 'participant_bluefin' },
  grantor: { type: 'person', id: 'person_ava_lin', name: 'Ava Lin', role: 'Managing Member' },
  grantee: { type: 'person', id: 'person_jordan_reyes', name: 'Jordan Reyes', role: 'Accounts Manager' },
  basis: 'officer',
  scope: [AuthorityScopes.ENROLL_PARTICIPANT, AuthorityScopes.SEND_DOCUMENTS],
  validFrom: '2026-01-01T00:00:00Z',
  evidence: [{ kind: 'document', ref: 'doc://bluefin/authorization-letter.pdf', source: 'consumer-upload' }],
  recordedAt: '2026-11-19T10:00:00Z',
  recordedBy: { type: 'person', id: 'ops_reviewer_1' },
  ...overrides,
});

export const consent = (overrides: Partial<ConsentRecord> = {}): ConsentRecord => ({
  id: 'consent_0001',
  subject: { type: 'participant', id: 'participant_bluefin' },
  givenBy: { type: 'person', id: 'person_ava_lin', name: 'Ava Lin' },
  purpose: 'network_enrollment',
  policyRef: 'enrollment-terms-v1',
  method: 'electronic_signature',
  givenAt: '2026-11-19T09:00:00Z',
  evidence: [{ kind: 'signed_consent', ref: 'doc://bluefin/consent.pdf' }],
  ...overrides,
});
