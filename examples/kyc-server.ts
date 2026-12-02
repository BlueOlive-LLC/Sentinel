/**
 * Example consuming application: a framework-free Node HTTP server that uses
 * Sentinel's KYC verification URL flow. Fictional; not tied to any network.
 *
 *   npm run example:kyc-server
 *
 * Provider:
 *   - DIDIT_API_KEY + DIDIT_WORKFLOW_ID + DIDIT_WEBHOOK_SECRET set -> real Didit
 *     (Didit must reach PUBLIC_URL/webhooks/kyc, e.g. through a tunnel).
 *   - otherwise -> the local Didit SIMULATOR (no real verification happens).
 * Storage:
 *   - SENTINEL_MYSQL_URL set -> MySQL/MariaDB (tables created automatically)
 *   - otherwise -> in memory
 *
 * Routes (consuming-app side, add your own auth in a real app):
 *   POST /api/verifications            {"externalReference": "...", "returnUrl"?: "..."}
 *   GET  /api/verifications/:id
 *   GET  /api/verifications?externalReference=...
 *   POST /api/verifications/:id/refresh  (polling fallback)
 * End user:
 *   GET  /verify/:token                 the link you send to the person
 *   GET  /kyc/done                      where the provider returns the person
 * Provider:
 *   POST /webhooks/kyc
 */
import { loadDotEnv } from './load-env.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  InMemoryEvidenceStore,
  InMemoryVerificationSessionStore,
  KycVerificationFlow,
  type IEvidenceStore,
  type IKYC,
  type IVerificationSessionStore,
  type VerificationResultEvent,
} from '@blueolive/sentinel-core';
import { DiditProvider } from '@blueolive/sentinel-provider-didit';
import { MockDidit } from '@blueolive/sentinel-provider-didit/testing';

export interface KycServerOptions {
  port?: number;
  host?: string;
  provider: IKYC;
  sessions?: IVerificationSessionStore;
  evidence?: IEvidenceStore;
  onResult?: (event: VerificationResultEvent) => void | Promise<void>;
  /**
   * Optional second listener that serves ONLY `POST /webhooks/kyc` (404 for
   * everything else). Tunnel this port, not the main one, so the API and the
   * verification links are never exposed publicly.
   */
  webhookPort?: number;
}

export interface RunningKycServer {
  url: string;
  /** Local URL of the webhook-only listener, when webhookPort is set. */
  webhookUrl?: string;
  flow: KycVerificationFlow;
  close: () => Promise<void>;
}

const MAX_BODY = 1024 * 1024;

const readRaw = (req: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  const isHtml = typeof body === 'string';
  res.writeHead(status, { 'content-type': isHtml ? 'text/html; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(isHtml ? body : JSON.stringify(body));
};

const page = (title: string, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px}</style></head>
<body><h1>${title}</h1><p>${text}</p></body></html>`;

export async function startKycServer(options: KycServerOptions): Promise<RunningKycServer> {
  const host = options.host ?? '127.0.0.1';
  let publicUrl = '';

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('[kyc-server]', err);
      if (!res.headersSent) send(res, 500, { error: 'internal_error' });
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, host, resolve));
  const addr = server.address();
  publicUrl = process.env.PUBLIC_URL ?? `http://${host}:${typeof addr === 'object' && addr ? addr.port : options.port}`;

  const flow = new KycVerificationFlow({
    provider: options.provider,
    sessions: options.sessions ?? new InMemoryVerificationSessionStore(),
    evidence: options.evidence ?? new InMemoryEvidenceStore(),
    linkBaseUrl: `${publicUrl}/verify`,
    onResult: options.onResult,
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', publicUrl);
    const path = url.pathname;

    if (req.method === 'POST' && path === '/api/verifications') {
      let input: { externalReference?: string; returnUrl?: string };
      try {
        input = JSON.parse((await readRaw(req)).toString('utf8'));
      } catch {
        return send(res, 400, { error: 'invalid_json' });
      }
      if (!input.externalReference) return send(res, 400, { error: 'externalReference_required' });
      const created = await flow.createVerification({
        externalReference: input.externalReference,
        returnUrl: input.returnUrl ?? `${publicUrl}/kyc/done`,
      });
      return send(res, 201, { id: created.verification.id, url: created.url, expiresAt: created.expiresAt });
    }

    if (req.method === 'GET' && path === '/api/verifications') {
      const ref = url.searchParams.get('externalReference');
      if (!ref) return send(res, 400, { error: 'externalReference_required' });
      return send(res, 200, await flow.listVerifications(ref));
    }

    const one = path.match(/^\/api\/verifications\/([^/]+)(\/refresh)?$/);
    if (one) {
      const id = decodeURIComponent(one[1]!);
      if (req.method === 'POST' && one[2]) await flow.refreshVerification(id);
      else if (req.method !== 'GET' || one[2]) return send(res, 405, { error: 'method_not_allowed' });
      const view = await flow.getVerification(id);
      return view ? send(res, 200, { ...view, evidence: await flow.getEvidenceHistory(id) }) : send(res, 404, { error: 'not_found' });
    }

    const link = path.match(/^\/verify\/([^/]+)$/);
    if (req.method === 'GET' && link) {
      const r = await flow.openVerificationLink(link[1]!);
      switch (r.kind) {
        case 'redirect':
          return send(res, 302, '', { location: r.url, 'referrer-policy': 'no-referrer' });
        case 'already_submitted':
          return send(res, 200, page('Already submitted', 'Your identity verification has been submitted. You can close this page.'));
        case 'expired':
          return send(res, 410, page('Link expired', 'This verification link has expired. Ask for a new one.'));
        default:
          return send(res, 404, page('Link not valid', 'This verification link is not valid.'));
      }
    }

    if (req.method === 'POST' && path === '/webhooks/kyc') return handleWebhookRoute(req, res);

    if (req.method === 'GET' && path === '/kyc/done') {
      return send(res, 200, page('Thank you', 'Your verification was received. You can close this page.'));
    }

    return send(res, 404, { error: 'not_found' });
  }

  async function handleWebhookRoute(req: IncomingMessage, res: ServerResponse) {
    const raw = await readRaw(req);
    // Debug aid: WEBHOOK_CAPTURE_DIR=<dir> saves each raw delivery so it can be replayed in tests.
    if (process.env.WEBHOOK_CAPTURE_DIR) {
      const file = join(process.env.WEBHOOK_CAPTURE_DIR, `webhook-${Date.now()}.json`);
      writeFileSync(file, JSON.stringify({ headers: req.headers, rawBodyBase64: raw.toString('base64') }, null, 2));
    }
    const result = await flow.handleWebhook({ rawBody: raw, headers: req.headers });
    console.log(`[webhook] ${new Date().toISOString()} ${JSON.stringify(result)}`);
    return send(res, result.status === 'rejected' ? 401 : 200, result);
  }

  let webhookServer: ReturnType<typeof createServer> | undefined;
  let webhookUrl: string | undefined;
  if (options.webhookPort !== undefined) {
    webhookServer = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method !== 'POST' || path !== '/webhooks/kyc') return send(res, 404, { error: 'not_found' });
      handleWebhookRoute(req, res).catch((err) => {
        console.error('[kyc-server webhook]', err);
        if (!res.headersSent) send(res, 500, { error: 'internal_error' });
      });
    });
    await new Promise<void>((resolve) => webhookServer!.listen(options.webhookPort, host, resolve));
    const waddr = webhookServer.address();
    webhookUrl = `http://${host}:${typeof waddr === 'object' && waddr ? waddr.port : options.webhookPort}/webhooks/kyc`;
  }

  const closeServer = (s?: ReturnType<typeof createServer>) =>
    new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve()));

  return {
    url: publicUrl,
    webhookUrl,
    flow,
    close: async () => {
      await closeServer(server);
      await closeServer(webhookServer);
    },
  };
}

// --- run directly ---------------------------------------------------------------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  loadDotEnv(); // only when run directly, never when imported by tests or the demo
  const port = Number(process.env.PORT ?? 4000);
  const env = process.env;
  let provider: IKYC;
  let mock: MockDidit | undefined;

  if (env.DIDIT_API_KEY && env.DIDIT_WORKFLOW_ID && env.DIDIT_WEBHOOK_SECRET) {
    provider = new DiditProvider({ apiKey: env.DIDIT_API_KEY, workflowId: env.DIDIT_WORKFLOW_ID, webhookSecret: env.DIDIT_WEBHOOK_SECRET });
    console.log('Provider: Didit (real API at https://verification.didit.me)');
  } else {
    const cfg = { apiKey: 'sk_test_simulator', webhookSecret: 'whsec_simulator', workflowId: 'wf-simulator' };
    mock = new MockDidit(cfg);
    await mock.listen(Number(env.MOCK_DIDIT_PORT ?? 4010));
    provider = new DiditProvider({ ...cfg, baseUrl: mock.baseUrl });
    console.log(`Provider: Didit SIMULATOR at ${mock.baseUrl} (set DIDIT_* env vars to use the real API)`);
  }

  let sessions: IVerificationSessionStore | undefined;
  let evidence: IEvidenceStore | undefined;
  if (env.SENTINEL_MYSQL_URL) {
    const mysql = (await import('mysql2/promise')).default;
    const { migrate, MySqlEvidenceStore, MySqlVerificationSessionStore } = await import('@blueolive/sentinel-store-mysql');
    const pool = mysql.createPool({ uri: env.SENTINEL_MYSQL_URL });
    await migrate(pool);
    sessions = new MySqlVerificationSessionStore(pool);
    evidence = new MySqlEvidenceStore(pool);
    console.log('Storage: MySQL');
  } else console.log('Storage: in memory');

  const running = await startKycServer({
    port,
    webhookPort: env.WEBHOOK_PORT ? Number(env.WEBHOOK_PORT) : undefined,
    provider,
    sessions,
    evidence,
    onResult: ({ verification, previousStatus }) =>
      console.log(`[result] ${verification.id} (${verification.externalReference}): ${previousStatus} -> ${verification.status} / ${verification.outcome}`),
  });
  if (mock) mock.webhookUrl = `${running.url}/webhooks/kyc`;
  console.log(`Sentinel example app on ${running.url}`);
  if (running.webhookUrl) console.log(`Webhook-only listener on ${running.webhookUrl} (tunnel this port only)`);
  console.log(`Try: curl -X POST ${running.url}/api/verifications -H "content-type: application/json" -d "{\\"externalReference\\":\\"applicant-1\\"}"`);
}
