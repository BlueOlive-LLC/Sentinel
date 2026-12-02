// Behaviour every storage backend must have. Run against each implementation.
import { describe, expect, it } from 'vitest';
import {
  DuplicateRecordError,
  EvidenceRecorder,
  VersionConflictError,
  type IEvidenceStore,
  type IVerificationSessionStore,
  type VerificationSession,
} from '@blueolive/sentinel-core';
import { passedIdentity } from './fixtures.js';

export function evidenceStoreContract(name: string, makeStore: () => Promise<IEvidenceStore>) {
  describe(`${name}: IEvidenceStore contract`, () => {
    it('appends and reads back records exactly', async () => {
      const store = await makeStore();
      const rec = await new EvidenceRecorder(store).recordIdentity(passedIdentity, { type: 'person', id: 'p1' });
      expect(await store.get(rec.id)).toEqual(rec);
      expect(await store.get('missing')).toBeUndefined();
    });

    it('rejects duplicate ids (append-only)', async () => {
      const store = await makeStore();
      const rec = await new EvidenceRecorder(store).recordIdentity(passedIdentity, { type: 'person', id: 'p1' });
      await expect(store.append(rec)).rejects.toBeInstanceOf(DuplicateRecordError);
    });

    it('lists a subject history in insertion order, filtered by kind', async () => {
      const store = await makeStore();
      const recorder = new EvidenceRecorder(store);
      const subject = { type: 'participant' as const, id: `part_${Math.random()}` };
      const base = {
        subject,
        method: 'document_review' as const,
        evidence: [],
        reviewer: { type: 'person' as const, id: 'r1' },
        verifiedAt: '2026-11-20T10:00:00Z',
        result: { outcome: 'passed' as const, findings: [] },
      };
      const a = await recorder.record({ ...base, kind: 'business_identifier' });
      const b = await recorder.record({ ...base, kind: 'business_name' });
      const c = await recorder.record({ ...base, kind: 'business_identifier', supersedes: a.id });
      expect((await store.listBySubject(subject)).map((r) => r.id)).toEqual([a.id, b.id, c.id]);
      expect((await store.listBySubject(subject, { kind: 'business_identifier' })).map((r) => r.id)).toEqual([a.id, c.id]);
      expect(await store.listBySubject({ type: 'person', id: subject.id })).toEqual([]);
    });
  });
}

const session = (id: string, over: Partial<VerificationSession> = {}): VerificationSession => ({
  id,
  externalReference: 'applicant-1',
  subject: { type: 'person', id: 'applicant-1' },
  provider: 'fake',
  status: 'created',
  outcome: 'pending',
  linkTokenHash: id.padEnd(64, '0').slice(0, 64),
  linkExpiresAt: '2026-12-02T00:00:00.000Z',
  metadata: { k: 'v' },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  version: 1,
  ...over,
});

export function sessionStoreContract(name: string, makeStore: () => Promise<IVerificationSessionStore>) {
  describe(`${name}: IVerificationSessionStore contract`, () => {
    it('creates and finds sessions by id, link hash and provider session id', async () => {
      const store = await makeStore();
      const s = session('a1', { providerSessionId: 'ps-1' });
      await store.create(s);
      expect(await store.get('a1')).toEqual(s);
      expect(await store.getByLinkTokenHash(s.linkTokenHash)).toEqual(s);
      expect(await store.getByProviderSessionId('fake', 'ps-1')).toEqual(s);
      expect(await store.getByProviderSessionId('other', 'ps-1')).toBeUndefined();
      expect(await store.get('nope')).toBeUndefined();
    });

    it('lists by external reference, newest first', async () => {
      const store = await makeStore();
      const ref = `ref_${Math.random()}`;
      await store.create(session('b1', { externalReference: ref, linkTokenHash: 'b'.repeat(64), createdAt: '2026-12-01T00:00:00.000Z' }));
      await store.create(session('b2', { externalReference: ref, linkTokenHash: 'c'.repeat(64), createdAt: '2026-12-01T01:00:00.000Z' }));
      expect((await store.listByExternalReference(ref)).map((s) => s.id)).toEqual(['b2', 'b1']);
    });

    it('updates with optimistic locking', async () => {
      const store = await makeStore();
      const s = session('c1', { linkTokenHash: 'd'.repeat(64) });
      await store.create(s);
      const next = { ...s, status: 'pending' as const, providerSessionId: 'ps-c1', version: 2 };
      await store.update(next, 1);
      expect(await store.get('c1')).toEqual(next);
      expect(await store.getByProviderSessionId('fake', 'ps-c1')).toEqual(next);
      await expect(store.update({ ...next, version: 3 }, 1)).rejects.toBeInstanceOf(VersionConflictError);
      await expect(store.update(session('missing', { version: 2 }), 1)).rejects.toBeInstanceOf(VersionConflictError);
    });

    it('records processed webhook events once', async () => {
      const store = await makeStore();
      const id = `evt_${Math.random()}`;
      expect(await store.hasProcessedEvent('fake', id)).toBe(false);
      expect(await store.markEventProcessed('fake', id, new Date())).toBe(true);
      expect(await store.markEventProcessed('fake', id, new Date())).toBe(false);
      expect(await store.hasProcessedEvent('fake', id)).toBe(true);
      expect(await store.hasProcessedEvent('other', id)).toBe(false);
    });
  });
}
