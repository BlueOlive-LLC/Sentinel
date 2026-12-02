// Runs against a real MySQL/MariaDB when SENTINEL_TEST_MYSQL_URL is set, e.g.
//   SENTINEL_TEST_MYSQL_URL=mysql://root@127.0.0.1:3306/sentinel_test
// Skipped otherwise. Each run uses its own table prefix and drops its tables.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mysql, { type Pool } from 'mysql2/promise';
import { EvidenceRecorder, InMemoryEvidenceStore, KycVerificationFlow } from '@blueolive/sentinel-core';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';
import { MockDidit } from '@blueolive/sentinel-provider-didit/testing';
import {
  EvidenceIntegrityError,
  MySqlEvidenceStore,
  MySqlVerificationSessionStore,
  installImmutabilityTriggers,
  migrate,
} from '@blueolive/sentinel-store-mysql';
import { evidenceStoreContract, sessionStoreContract } from '../../core/test/contracts.js';
import { passedIdentity } from '../../core/test/fixtures.js';

const url = process.env.SENTINEL_TEST_MYSQL_URL;
const prefix = `st${Date.now().toString(36)}_`;
let pool: Pool;

describe.skipIf(!url)('MySQL store', () => {
  beforeAll(async () => {
    const u = new URL(url!);
    const db = u.pathname.slice(1);
    const admin = await mysql.createConnection({ host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) });
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4`);
    await admin.end();
    pool = mysql.createPool({ uri: url!, connectionLimit: 5 });
    await migrate(pool, { tablePrefix: prefix });
    await migrate(pool, { tablePrefix: prefix }); // idempotent
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['evidence_records', 'verification_sessions', 'processed_events']) {
      await pool.query(`DROP TABLE IF EXISTS \`${prefix}${t}\``);
    }
    await pool.end();
  });

  evidenceStoreContract('MySqlEvidenceStore', async () => new MySqlEvidenceStore(pool, { tablePrefix: prefix }));
  sessionStoreContract('MySqlVerificationSessionStore', async () => {
    // Contract tests reuse fixed ids; give each test a clean table.
    await pool.query(`DELETE FROM \`${prefix}verification_sessions\``);
    return new MySqlVerificationSessionStore(pool, { tablePrefix: prefix });
  });

  it('round-trips records identically to the in-memory store', async () => {
    const mem = new InMemoryEvidenceStore();
    const sql = new MySqlEvidenceStore(pool, { tablePrefix: prefix });
    const opts = { now: () => new Date('2026-12-01T00:00:00Z'), newId: () => `rt_${prefix}` };
    const a = await new EvidenceRecorder(mem, opts).recordIdentity(passedIdentity, { type: 'person', id: 'rt' });
    const b = await new EvidenceRecorder(sql, opts).recordIdentity(passedIdentity, { type: 'person', id: 'rt' });
    expect(b).toEqual(a);
    expect(await sql.get(b.id)).toEqual(await mem.get(a.id));
  });

  it('detects a record altered directly in the database', async () => {
    const store = new MySqlEvidenceStore(pool, { tablePrefix: prefix });
    const rec = await new EvidenceRecorder(store).recordIdentity(passedIdentity, { type: 'person', id: 'tamper' });
    await pool.query(
      `UPDATE \`${prefix}evidence_records\` SET record_json = REPLACE(record_json, '"passed"', '"failed"') WHERE id = ?`,
      [rec.id],
    );
    await expect(store.get(rec.id)).rejects.toBeInstanceOf(EvidenceIntegrityError);
    await pool.query(`DELETE FROM \`${prefix}evidence_records\` WHERE id = ?`, [rec.id]);
  });

  it('optional triggers block UPDATE and DELETE on evidence', async () => {
    try {
      await installImmutabilityTriggers(pool, { tablePrefix: prefix });
    } catch (err) {
      console.warn('Skipping trigger test (no TRIGGER privilege?):', (err as Error).message);
      return;
    }
    const store = new MySqlEvidenceStore(pool, { tablePrefix: prefix });
    const rec = await new EvidenceRecorder(store).recordIdentity(passedIdentity, { type: 'person', id: 'locked' });
    await expect(pool.query(`UPDATE \`${prefix}evidence_records\` SET kind = 'x' WHERE id = ?`, [rec.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM \`${prefix}evidence_records\` WHERE id = ?`, [rec.id])).rejects.toThrow(/append-only/);
    expect(await store.get(rec.id)).toEqual(rec);
    for (const op of ['update', 'delete']) await pool.query(`DROP TRIGGER IF EXISTS \`${prefix}evidence_no_${op}\``);
  });

  it('runs the full Didit (simulated) lifecycle on MySQL, including duplicate webhooks', async () => {
    const cfg = { apiKey: 'sk_test_mock', webhookSecret: 'whsec_mock', workflowId: 'wf-0001' };
    const mock = new MockDidit(cfg);
    const flow = new KycVerificationFlow({
      provider: new DiditProvider({ ...cfg, baseUrl: mock.baseUrl, fetch: mock.fetch }),
      sessions: new MySqlVerificationSessionStore(pool, { tablePrefix: prefix }),
      evidence: new MySqlEvidenceStore(pool, { tablePrefix: prefix }),
      linkBaseUrl: 'https://network.example.org/kyc/verify',
    });
    const { url: link, verification } = await flow.createVerification({ externalReference: `mysql-applicant-${prefix}` });
    expect((await flow.openVerificationLink(link.split('/').pop()!)).kind).toBe('redirect');
    const hook = mock.complete([...mock.sessions.keys()][0]!, 'approve');
    const results = await Promise.all([flow.handleWebhook(hook), flow.handleWebhook(hook), flow.handleWebhook(hook)]);
    expect(results.filter((r) => r.status === 'processed')).toHaveLength(1);
    expect(await flow.getVerification(verification.id)).toMatchObject({ status: 'completed', outcome: 'passed' });
    expect(await flow.getEvidenceHistory(verification.id)).toHaveLength(1);
  });
});
