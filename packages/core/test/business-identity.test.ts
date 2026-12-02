// Fictional businesses and identifiers only.
import { describe, expect, it } from 'vitest';
import { EvidenceRecorder, InMemoryEvidenceStore, assessBusinessIdentity, type BusinessIdentityInput } from '@blueolive/sentinel-core';
import { dbnaIdentifierProfile } from '@blueolive/sentinel-profile-dbnalliance';

const letter = { kind: 'document' as const, ref: 'doc://bluefin/irs-ein-letter.pdf', source: 'consumer-upload' };
const base: BusinessIdentityInput = {
  participant: { type: 'participant', id: 'participant_bluefin' },
  claimedName: 'Bluefin Hardware Supply LLC',
  identifier: { scheme: 'US:EIN', value: '12-3456789' },
  evidence: [{ reference: letter, statedName: 'BLUEFIN HARDWARE SUPPLY, L.L.C.', statedIdentifier: { value: '12-3456789' } }],
  reviewer: { type: 'person', id: 'ops_reviewer_1', displayName: 'Ops Reviewer' },
  verifiedAt: '2026-12-01T12:00:00.000Z',
};
const codes = (r: { findings: { code: string }[] }) => r.findings.map((f) => f.code);

describe('assessBusinessIdentity', () => {
  it('passes when name and identifier match the evidence, and builds a dated record', () => {
    const r = assessBusinessIdentity(base);
    expect(r.outcome).toBe('passed');
    expect(codes(r)).toEqual(['NAME_MATCH_NORMALIZED']);
    expect(r.identifier).toEqual({ scheme: 'US:EIN', value: '123456789', raw: '12-3456789' });
    expect(r.record).toMatchObject({
      kind: 'business_identity',
      subject: { type: 'participant', id: 'participant_bluefin' },
      method: 'document_review',
      evidence: [letter],
      reviewer: { id: 'ops_reviewer_1' },
      verifiedAt: '2026-12-01T12:00:00.000Z',
      result: { outcome: 'passed', data: { claimedName: 'Bluefin Hardware Supply LLC', identifier: { value: '123456789' } } },
    });
  });

  it('the record can be stored as append-only evidence', async () => {
    const store = new InMemoryEvidenceStore();
    const saved = await new EvidenceRecorder(store).record(assessBusinessIdentity(base).record);
    expect(await store.listBySubject({ type: 'participant', id: 'participant_bluefin' }, { kind: 'business_identity' })).toEqual([saved]);
  });

  it('flags NAME_MISMATCH', () => {
    const r = assessBusinessIdentity({ ...base, evidence: [{ ...base.evidence[0]!, statedName: 'Bluefin Holdings Inc' }] });
    expect(r.outcome).toBe('failed');
    expect(codes(r)).toContain('NAME_MISMATCH');
  });

  it('flags IDENTIFIER_INVALID (generic validation)', () => {
    const r = assessBusinessIdentity({ ...base, identifier: { scheme: 'US:EIN', value: '12-345' } });
    expect(r.outcome).toBe('failed');
    expect(codes(r)).toEqual(expect.arrayContaining(['IDENTIFIER_INVALID', 'IDENTIFIER_FORMAT_INVALID']));
  });

  it('flags EVIDENCE_MISSING', () => {
    const r = assessBusinessIdentity({ ...base, evidence: [] });
    expect(r.outcome).toBe('failed');
    expect(codes(r)).toEqual(['EVIDENCE_MISSING']);
    expect(r.record.evidence).toEqual([]);
  });

  it('flags an identifier on the evidence that differs from the claim', () => {
    const r = assessBusinessIdentity({ ...base, evidence: [{ ...base.evidence[0]!, statedIdentifier: { value: '98-7654321' } }] });
    expect(codes(r)).toContain('IDENTIFIER_MISMATCH');
    expect(r.identifierChecks[0]).toMatchObject({ matches: false, stated: { value: '987654321' } });
  });

  it('warns when the evidence states neither the name nor the identifier', () => {
    const r = assessBusinessIdentity({ ...base, evidence: [{ reference: letter }] });
    expect(r.outcome).toBe('inconclusive');
    expect(codes(r)).toEqual(['NAME_NOT_EVIDENCED', 'IDENTIFIER_NOT_EVIDENCED']);
  });

  it('applies a network policy profile when given (DBNAlliance)', () => {
    const ok = assessBusinessIdentity({ ...base, identifierPolicy: dbnaIdentifierProfile });
    expect(ok.outcome).toBe('passed');
    expect(ok.record.result.data).toMatchObject({ identifierPolicy: { id: 'dbnalliance-identifiers', version: '1.2.1' } });

    const legacy = assessBusinessIdentity({ ...base, identifier: { scheme: 'EIN', value: '12-3456789' }, identifierPolicy: dbnaIdentifierProfile });
    expect(legacy.outcome).toBe('failed');
    expect(codes(legacy)).toEqual(expect.arrayContaining(['IDENTIFIER_INVALID', 'DBNA_SCHEME_REMOVED']));
  });

  it('in generic mode an unknown scheme is supported (not IDENTIFIER_INVALID), only warned', () => {
    const r = assessBusinessIdentity({
      ...base,
      identifier: { scheme: 'XX:LOCAL', value: 'A-1' },
      evidence: [{ ...base.evidence[0]!, statedIdentifier: { value: 'A-1' } }],
    });
    expect(codes(r)).not.toContain('IDENTIFIER_INVALID');
    expect(codes(r)).toContain('IDENTIFIER_SCHEME_UNKNOWN');
    expect(r.outcome).toBe('inconclusive');
  });
});
