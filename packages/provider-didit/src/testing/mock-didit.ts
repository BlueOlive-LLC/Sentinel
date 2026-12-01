/**
 * Local simulator of the parts of the Didit v3 Verification API that the
 * adapter uses, plus a fake hosted verification page. For tests, demos and
 * offline development only.
 *
 * It is built from Didit's PUBLIC DOCUMENTATION, not from captured sandbox
 * traffic, so it can differ from the real service. Passing tests against this
 * simulator does NOT prove the real Didit integration works; run
 * examples/didit-sandbox-check.ts with a sandbox key for that.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

export type MockScenario =
  | 'approve'
  | 'decline_face_match'
  | 'decline_document_expired'
  | 'review_liveness'
  | 'approve_without_liveness'
  | 'abandon'
  | 'start';

export interface MockDiditOptions {
  apiKey: string;
  webhookSecret: string;
  workflowId: string;
  /** Where simulated webhooks are POSTed (for listen() mode). */
  webhookUrl?: string;
  now?: () => Date;
}

interface MockSession {
  session_id: string;
  session_number: number;
  session_token: string;
  workflow_id: string;
  vendor_data?: string;
  callback?: string;
  metadata?: Record<string, unknown>;
  expected_details?: Record<string, unknown>;
  status: string;
  created_at: string;
  updated_at: string;
  features: Record<string, unknown>;
  deleted: boolean;
}

export interface MockWebhook {
  rawBody: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

const json = (status: number, body: unknown) => ({ status, body });

export class MockDidit {
  readonly sessions = new Map<string, MockSession>();
  /** Every API request received, for assertions. */
  readonly requests: { method: string; path: string; headers: Record<string, string>; body?: unknown }[] = [];
  /** Every webhook delivered by listen() mode. */
  readonly deliveries: { webhook: MockWebhook; status: number }[] = [];
  baseUrl = 'https://mock-didit.invalid';
  /** Where listen() mode POSTs webhooks. Can be set after the receiving server starts. */
  webhookUrl?: string;
  private counter = 0;
  private server?: Server;
  private readonly now: () => Date;

  constructor(private readonly options: MockDiditOptions) {
    this.now = options.now ?? (() => new Date());
    this.webhookUrl = options.webhookUrl;
  }

  /** A fetch-compatible function that routes requests to this simulator. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
    const res = this.handleApi(init?.method ?? 'GET', url.pathname, headers, body);
    return new Response(res.body === undefined ? null : JSON.stringify(res.body), {
      status: res.status,
      headers: { 'content-type': 'application/json' },
    });
  };

  handleApi(method: string, path: string, headers: Record<string, string>, body?: any) {
    this.requests.push({ method, path, headers, body });
    if (headers['x-api-key'] !== this.options.apiKey) return json(401, { detail: 'Invalid API key.' });

    if (method === 'POST' && path === '/v3/session/') {
      if (body?.workflow_id !== this.options.workflowId) return json(400, { workflow_id: ['Unknown workflow.'] });
      // Documented: an unfinished KYC session with the same (workflow_id, vendor_data) is returned again.
      const existing = [...this.sessions.values()].find(
        (s) => s.vendor_data === body.vendor_data && s.workflow_id === body.workflow_id && ['Not Started', 'In Progress'].includes(s.status),
      );
      const s = existing ?? this.newSession(body);
      return json(existing ? 200 : 201, this.createResponse(s));
    }

    const decision = path.match(/^\/v3\/session\/([^/]+)\/decision\/$/);
    if (method === 'GET' && decision) {
      const s = this.sessions.get(decision[1]!);
      if (!s || s.deleted) return json(404, { detail: 'Not found.' });
      return json(200, this.decision(s));
    }

    const del = path.match(/^\/v3\/session\/([^/]+)\/delete\/$/);
    if (method === 'DELETE' && del) {
      const s = this.sessions.get(del[1]!);
      if (!s || s.deleted) return json(404, { detail: 'Not found.' });
      s.deleted = true;
      return json(200, { session_id: s.session_id, session_number: s.session_number, face_retention_outcome: 'deleted' });
    }
    return json(404, { detail: 'Not found.' });
  }

  /** Simulate the end user finishing the hosted flow. Returns the signed webhook. */
  complete(sessionId: string, scenario: MockScenario): MockWebhook {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Unknown mock session ${sessionId}`);
    const doc = {
      node_id: 'feature_ocr',
      status: 'Approved',
      document_type: 'Identity Card',
      document_number: 'X00012345',
      first_name: 'Jordan',
      last_name: 'Reyes',
      date_of_birth: '1990-05-17',
      expiration_date: '2031-05-16',
      issuing_state: 'USA',
      nationality: 'USA',
      warnings: [] as unknown[],
    };
    const liveness = { node_id: 'feature_liveness', status: 'Approved', method: 'ACTIVE_3D', score: 91.5, warnings: [] as unknown[] };
    const face = { node_id: 'feature_face', status: 'Approved', score: 88.2, warnings: [] as unknown[] };

    switch (scenario) {
      case 'start':
        s.status = 'In Progress';
        s.features = {};
        break;
      case 'approve':
        s.status = 'Approved';
        s.features = { id_verifications: [doc], liveness_checks: [liveness], face_matches: [face] };
        break;
      case 'approve_without_liveness':
        s.status = 'Approved';
        s.features = { id_verifications: [doc], face_matches: [face] };
        break;
      case 'decline_face_match':
        s.status = 'Declined';
        s.features = {
          id_verifications: [doc],
          liveness_checks: [liveness],
          face_matches: [{ ...face, status: 'Declined', score: 31.4, warnings: [
            { risk: 'LOW_FACE_MATCH_SIMILARITY', log_type: 'error', short_description: 'Low face match similarity',
              long_description: 'The selfie does not match the document portrait.' },
          ] }],
        };
        break;
      case 'decline_document_expired':
        s.status = 'Declined';
        s.features = {
          id_verifications: [{ ...doc, status: 'Declined', expiration_date: '2020-01-01', warnings: [
            { risk: 'DOCUMENT_EXPIRED', log_type: 'error', short_description: 'Document expired', long_description: 'The document has expired.' },
          ] }],
          liveness_checks: [liveness],
          face_matches: [face],
        };
        break;
      case 'review_liveness':
        s.status = 'In Review';
        s.features = {
          id_verifications: [doc],
          liveness_checks: [{ ...liveness, status: 'In Review', score: 52.0, warnings: [
            { risk: 'LOW_LIVENESS_SCORE', log_type: 'warning', short_description: 'Low liveness score', long_description: 'Liveness score below threshold.' },
          ] }],
          face_matches: [face],
        };
        break;
      case 'abandon':
        s.status = 'Abandoned';
        s.features = {};
        break;
    }
    s.updated_at = this.now().toISOString();
    return this.webhookFor(s);
  }

  /** Simulate a reviewer changing the decision in the Didit console. */
  setStatus(sessionId: string, status: 'Approved' | 'Declined'): MockWebhook {
    const s = this.sessions.get(sessionId)!;
    s.status = status;
    s.updated_at = this.now().toISOString();
    return this.webhookFor(s);
  }

  /** Build a signed status.updated webhook for the session's current state. */
  webhookFor(s: MockSession, overrides: { eventId?: string; timestamp?: number } = {}): MockWebhook {
    const timestamp = overrides.timestamp ?? Math.floor(this.now().getTime() / 1000);
    const terminal = ['Approved', 'Declined', 'In Review', 'Abandoned'].includes(s.status);
    const body: Record<string, unknown> = {
      event_id: overrides.eventId ?? randomUUID(),
      webhook_type: 'status.updated',
      timestamp,
      created_at: timestamp,
      application_id: 'app_mock',
      environment: 'sandbox',
      session_id: s.session_id,
      status: s.status,
      workflow_id: s.workflow_id,
      vendor_data: s.vendor_data,
      metadata: s.metadata ?? null,
      ...(terminal && { decision: this.decision(s) }),
    };
    const rawBody = JSON.stringify(body);
    return {
      rawBody,
      body,
      headers: {
        'content-type': 'application/json',
        'x-signature': createHmac('sha256', this.options.webhookSecret).update(rawBody).digest('hex'),
        'x-timestamp': String(timestamp),
        'user-agent': 'DiditWebhook/2.0 (mock)',
      },
    };
  }

  /** Re-sign an arbitrary body (for negative tests). */
  sign(rawBody: string, secret = this.options.webhookSecret) {
    return createHmac('sha256', secret).update(rawBody).digest('hex');
  }

  // --- HTTP mode: API + fake hosted page, for runnable examples ---------------

  async listen(port = 0, host = '127.0.0.1'): Promise<string> {
    this.server = createServer((req, res) => {
      this.route(req)
        .then(({ status, body, headers }) => {
          res.writeHead(status, headers);
          res.end(body);
        })
        .catch((err) => {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end(String(err));
        });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, host, resolve));
    const addr = this.server.address();
    this.baseUrl = `http://${host}:${typeof addr === 'object' && addr ? addr.port : port}`;
    return this.baseUrl;
  }

  async close() {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private async route(req: IncomingMessage): Promise<{ status: number; body: string; headers: Record<string, string> }> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    const raw = await readBody(req);

    const page = url.pathname.match(/^\/session\/([A-Za-z0-9_-]+)$/);
    if (req.method === 'GET' && page) {
      const s = this.byToken(page[1]!);
      if (!s) return { status: 404, body: 'Unknown session', headers: { 'content-type': 'text/plain' } };
      if (s.status === 'Not Started') s.status = 'In Progress';
      return { status: 200, body: hostedPage(s), headers: { 'content-type': 'text/html; charset=utf-8' } };
    }

    const submit = url.pathname.match(/^\/session\/([A-Za-z0-9_-]+)\/complete$/);
    if (req.method === 'POST' && submit) {
      const s = this.byToken(submit[1]!);
      if (!s) return { status: 404, body: 'Unknown session', headers: { 'content-type': 'text/plain' } };
      const scenario = (url.searchParams.get('scenario') ?? new URLSearchParams(raw).get('scenario') ?? 'approve') as MockScenario;
      await this.deliver(this.complete(s.session_id, scenario));
      const back = s.callback ? withParams(s.callback, { verificationSessionId: s.session_id, status: s.status }) : undefined;
      return back
        ? { status: 303, body: '', headers: { location: back } }
        : { status: 200, body: `Finished: ${s.status}`, headers: { 'content-type': 'text/plain' } };
    }

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
    const api = this.handleApi(req.method ?? 'GET', url.pathname, headers, raw ? JSON.parse(raw) : undefined);
    return { status: api.status, body: JSON.stringify(api.body ?? null), headers: { 'content-type': 'application/json' } };
  }

  /** POST a webhook to options.webhookUrl, as Didit would. */
  async deliver(webhook: MockWebhook): Promise<number> {
    if (!this.webhookUrl) return 0;
    const res = await fetch(this.webhookUrl, { method: 'POST', headers: webhook.headers, body: webhook.rawBody });
    this.deliveries.push({ webhook, status: res.status });
    return res.status;
  }

  private byToken(token: string) {
    return [...this.sessions.values()].find((s) => s.session_token === token);
  }

  private newSession(body: any): MockSession {
    const now = this.now().toISOString();
    const s: MockSession = {
      session_id: randomUUID(),
      session_number: ++this.counter,
      session_token: randomBytes(12).toString('base64url'),
      workflow_id: body.workflow_id,
      vendor_data: body.vendor_data,
      callback: body.callback,
      metadata: body.metadata,
      expected_details: body.expected_details,
      status: 'Not Started',
      created_at: now,
      updated_at: now,
      features: {},
      deleted: false,
    };
    this.sessions.set(s.session_id, s);
    return s;
  }

  private createResponse(s: MockSession) {
    return {
      session_id: s.session_id,
      session_kind: 'user',
      session_number: s.session_number,
      session_token: s.session_token,
      url: `${this.baseUrl}/session/${s.session_token}`,
      status: s.status,
      workflow_id: s.workflow_id,
      vendor_data: s.vendor_data,
      metadata: s.metadata ?? null,
      callback: s.callback ?? null,
      expires_at: new Date(Date.parse(s.created_at) + 7 * 86400_000).toISOString(),
    };
  }

  private decision(s: MockSession) {
    return {
      session_id: s.session_id,
      session_kind: 'user',
      session_number: s.session_number,
      session_url: `${this.baseUrl}/session/${s.session_token}`,
      status: s.status,
      workflow_id: s.workflow_id,
      vendor_data: s.vendor_data,
      metadata: s.metadata ?? null,
      callback: s.callback ?? null,
      features: ['ID_VERIFICATION', 'LIVENESS', 'FACE_MATCH'],
      created_at: s.created_at,
      // Shape matches a real sandbox decision (2026-12-01): no top-level updated_at;
      // the decision time is decision_trace.decided_at, and unfinished features are null.
      decision_trace: {
        status: s.status,
        decided_by: 'automatic',
        decided_at: ['Approved', 'Declined', 'In Review'].includes(s.status) ? s.updated_at : null,
      },
      environment: 'sandbox',
      id_verifications: null,
      liveness_checks: null,
      face_matches: null,
      ...s.features,
    };
  }
}

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const withParams = (url: string, params: Record<string, string>) => {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.href;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function hostedPage(s: MockSession) {
  const buttons = (
    [
      ['approve', 'Approve'],
      ['decline_face_match', 'Decline: face mismatch'],
      ['decline_document_expired', 'Decline: expired document'],
      ['review_liveness', 'Send to manual review'],
      ['abandon', 'Abandon'],
    ] as const
  )
    .map(([v, label]) => `<button name="scenario" value="${v}">${label}</button>`)
    .join(' ');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mock identity verification</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px}button{margin:4px 0;padding:8px 12px}</style>
</head><body>
<h1>Mock identity verification</h1>
<p><strong>Simulator only.</strong> This page stands in for the provider's hosted ID + selfie flow. No real verification happens.</p>
<p>Session <code>${esc(s.session_id)}</code></p>
<form method="post" action="/session/${esc(s.session_token)}/complete">${buttons}</form>
</body></html>`;
}
