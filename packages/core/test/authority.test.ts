import { describe, expect, it } from 'vitest';
import { AuthorityScopes, assessDelegatedAuthority } from '@blueolive/sentinel-core';
import { authority, consent, passedIdentity } from './fixtures.js';

const base = {
  requiredScope: AuthorityScopes.ENROLL_PARTICIPANT,
  participantId: 'participant_bluefin',
  actorId: 'person_jordan_reyes',
  at: new Date('2026-11-25T00:00:00Z'),
};

const codes = (r: { findings: { code: string }[] }) => r.findings.map((f) => f.code);

describe('assessDelegatedAuthority', () => {
  it('passes with identity, an evidenced authority covering the scope, and consent', () => {
    const r = assessDelegatedAuthority({
      ...base,
      authorities: [authority()],
      actorIdentity: passedIdentity,
      consents: [consent()],
      requiredConsentPurpose: 'network_enrollment',
    });
    expect(r.outcome).toBe('passed');
    expect(r.authorityId).toBe('auth_0001');
  });

  it('does not treat a passed identity check as authority', () => {
    const r = assessDelegatedAuthority({ ...base, authorities: [], actorIdentity: passedIdentity });
    expect(r.outcome).toBe('failed');
    expect(codes(r)).toEqual(['AUTHORITY_NOT_RECORDED']);
  });

  it('flags missing authorization evidence', () => {
    const r = assessDelegatedAuthority({ ...base, authorities: [authority({ evidence: [] })], actorIdentity: passedIdentity });
    expect(r.outcome).toBe('failed');
    expect(codes(r)).toContain('AUTHORITY_EVIDENCE_MISSING');
  });

  it('flags a scope that does not cover the action', () => {
    const r = assessDelegatedAuthority({
      ...base,
      requiredScope: AuthorityScopes.REVOKE_PARTICIPANT,
      authorities: [authority()],
      actorIdentity: passedIdentity,
    });
    expect(codes(r)).toEqual(['AUTHORITY_SCOPE_INSUFFICIENT']);
  });

  it('flags expired and revoked authority', () => {
    expect(
      codes(assessDelegatedAuthority({ ...base, authorities: [authority({ validUntil: '2026-06-01T00:00:00Z' })], actorIdentity: passedIdentity })),
    ).toEqual(['AUTHORITY_NOT_VALID_AT_TIME']);
    expect(
      codes(assessDelegatedAuthority({ ...base, authorities: [authority({ revokedAt: '2026-11-21T00:00:00Z' })], actorIdentity: passedIdentity })),
    ).toEqual(['AUTHORITY_REVOKED']);
  });

  it('ignores authority granted to someone else', () => {
    const r = assessDelegatedAuthority({ ...base, actorId: 'person_someone_else', authorities: [authority()], actorIdentity: passedIdentity });
    expect(codes(r)).toEqual(['AUTHORITY_NOT_RECORDED']);
  });

  it('warns about self-granted authority and an unverified actor', () => {
    const r = assessDelegatedAuthority({
      ...base,
      authorities: [authority({ grantor: { type: 'person', id: 'person_jordan_reyes', name: 'Jordan Reyes' } })],
    });
    expect(r.outcome).toBe('inconclusive');
    expect(codes(r)).toEqual(['AUTHORITY_SELF_GRANTED', 'ACTOR_IDENTITY_NOT_VERIFIED']);
  });

  it('flags missing and withdrawn consent', () => {
    const missing = assessDelegatedAuthority({
      ...base, authorities: [authority()], actorIdentity: passedIdentity, consents: [], requiredConsentPurpose: 'network_enrollment',
    });
    expect(codes(missing)).toEqual(['CONSENT_MISSING']);
    const withdrawn = assessDelegatedAuthority({
      ...base, authorities: [authority()], actorIdentity: passedIdentity,
      consents: [consent({ withdrawnAt: '2026-11-22T00:00:00Z' })], requiredConsentPurpose: 'network_enrollment',
    });
    expect(codes(withdrawn)).toEqual(['CONSENT_WITHDRAWN']);
  });
});
