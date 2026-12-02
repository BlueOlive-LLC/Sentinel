import { describe, expect, it } from 'vitest';
import { DuplicateRecordError, EvidenceRecorder, InMemoryEvidenceStore, currentRecords } from '@blueolive/sentinel-core';
import { passedIdentity } from './fixtures.js';

const person = { type: 'person' as const, id: 'person_jordan_reyes' };
const participant = { type: 'participant' as const, id: 'participant_bluefin' };

const setup = () => {
  let n = 0;
  const store = new InMemoryEvidenceStore();
  const recorder = new EvidenceRecorder(store, {
    now: () => new Date('2026-11-25T12:00:00Z'),
    newId: () => `rec_${++n}`,
  });
  return { store, recorder };
};

describe('evidence records', () => {
  it('records an identity result with a provider-session evidence reference', async () => {
    const { store, recorder } = setup();
    const rec = await recorder.recordIdentity(passedIdentity, person);
    expect(rec).toMatchObject({
      schemaVersion: '0.1.0',
      id: 'rec_1',
      kind: 'identity',
      method: 'kyc_provider',
      evidence: [{ kind: 'provider_session', ref: 'sess_0001' }],
      result: { outcome: 'passed' },
      recordedAt: '2026-11-25T12:00:00.000Z',
    });
    expect(await store.get('rec_1')).toEqual(rec);
  });

  it('keeps history: corrections supersede rather than overwrite', async () => {
    const { store, recorder } = setup();
    const first = await recorder.record({
      kind: 'business_identifier',
      subject: participant,
      method: 'document_review',
      evidence: [{ kind: 'document', ref: 'doc://bluefin/ein-letter.pdf' }],
      reviewer: { type: 'person', id: 'ops_reviewer_1' },
      verifiedAt: '2026-11-20T10:00:00Z',
      result: { outcome: 'passed', findings: [], data: { scheme: 'US:EIN', value: '123456788' } },
    });
    await recorder.record({
      kind: 'business_identifier',
      subject: participant,
      method: 'document_review',
      evidence: [{ kind: 'document', ref: 'doc://bluefin/ein-letter.pdf' }],
      reviewer: { type: 'person', id: 'ops_reviewer_2' },
      verifiedAt: '2026-11-24T10:00:00Z',
      result: { outcome: 'passed', findings: [], data: { scheme: 'US:EIN', value: '123456789' } },
      supersedes: first.id,
    });

    const history = await store.listBySubject(participant);
    expect(history.map((r) => r.id)).toEqual(['rec_1', 'rec_2']);
    expect(currentRecords(history).map((r) => r.id)).toEqual(['rec_2']);
  });

  it('rejects duplicate ids, unknown supersedes and invalid records', async () => {
    const { store, recorder } = setup();
    const rec = await recorder.recordIdentity(passedIdentity, person);
    await expect(store.append(rec)).rejects.toBeInstanceOf(DuplicateRecordError);
    await expect(recorder.record({ ...rec, id: undefined, supersedes: 'nope' })).rejects.toThrow(/unknown record/);
    await expect(
      recorder.record({ ...rec, id: undefined, verifiedAt: 'yesterday' }),
    ).rejects.toThrow();
  });

  it('returns copies so stored records cannot be mutated', async () => {
    const { store, recorder } = setup();
    const rec = await recorder.recordIdentity(passedIdentity, person);
    const fetched = (await store.get(rec.id))!;
    fetched.result.outcome = 'failed';
    expect((await store.get(rec.id))!.result.outcome).toBe('passed');
  });
});
