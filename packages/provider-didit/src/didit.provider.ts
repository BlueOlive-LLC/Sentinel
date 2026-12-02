/**
 * DISCLAIMER
 * ----------
 * Didit (https://didit.me) is used here as an EXAMPLE / REFERENCE provider
 * only. Didit is not officially affiliated with, sponsored by, or endorsed by
 * this library, and this library is not affiliated with or endorsed by Didit.
 * Any identity verification provider can be integrated by implementing the
 * IKYC interface from @blueolive/sentinel-core. Check Didit's own terms, pricing and
 * data-protection obligations before using it in production.
 *
 * API reference: https://docs.didit.me (Verification API v3).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  CreateKycSessionInput,
  IKYC,
  IdentityVerificationResult,
  KycSession,
  KycWebhookEvent,
  KycWebhookRequest,
} from '@blueolive/sentinel-core';
import { normalizeDecision, normalizeStatus } from './normalize.js';

export interface DiditProviderOptions {
  /** Server-side API key (sandbox keys start with `sk_test_`). Never ship it to a browser. */
  apiKey: string;
  /** Workflow configured in the Didit console with ID document, liveness and face match. */
  workflowId: string;
  /**
   * Webhook secret(s) from the Didit console. Pass several during a rotation;
   * any match is accepted.
   */
  webhookSecret: string | readonly string[];
  /** Default https://verification.didit.me */
  baseUrl?: string;
  /** Maximum webhook age in seconds. Default 300. */
  webhookToleranceSeconds?: number;
  /** HTTP timeout in ms. Default 15000. */
  timeoutMs?: number;
  /** Injected for tests or custom HTTP stacks. Default: global fetch. */
  fetch?: typeof fetch;
  now?: () => Date;
}

export class DiditApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Didit API request failed with HTTP ${status}.`);
    this.name = 'DiditApiError';
  }
}

const header = (headers: KycWebhookRequest['headers'], name: string): string | undefined => {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  const v = key ? headers[key] : undefined;
  return Array.isArray(v) ? v[0] : v;
};

const toBuffer = (body: Uint8Array | string) => (typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body));

const toIso = (v: unknown): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString();
  return undefined;
};

const toEpochSeconds = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v : Math.floor(v / 1000);
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return Math.floor(Date.parse(v) / 1000);
  return undefined;
};

export class DiditProvider implements IKYC {
  readonly name = 'didit';
  private readonly baseUrl: string;
  private readonly secrets: readonly string[];
  private readonly tolerance: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly options: DiditProviderOptions) {
    if (!options.apiKey) throw new Error('Didit apiKey is required.');
    if (!options.workflowId) throw new Error('Didit workflowId is required.');
    this.secrets = (Array.isArray(options.webhookSecret) ? options.webhookSecret : [options.webhookSecret]).filter(Boolean);
    if (this.secrets.length === 0) throw new Error('Didit webhookSecret is required.');
    this.baseUrl = (options.baseUrl ?? 'https://verification.didit.me').replace(/\/+$/, '');
    this.tolerance = options.webhookToleranceSeconds ?? 300;
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
  }

  async createSession(input: CreateKycSessionInput): Promise<KycSession> {
    const expected = input.expectedDetails;
    const body: Record<string, unknown> = {
      workflow_id: this.options.workflowId,
      vendor_data: input.referenceId,
    };
    if (input.returnUrl) body.callback = input.returnUrl;
    if (input.locale) body.language = input.locale;
    if (input.metadata && Object.keys(input.metadata).length) body.metadata = input.metadata;
    if (expected && (expected.firstName || expected.lastName || expected.dateOfBirth)) {
      body.expected_details = {
        ...(expected.firstName && { first_name: expected.firstName }),
        ...(expected.lastName && { last_name: expected.lastName }),
        ...(expected.dateOfBirth && { date_of_birth: expected.dateOfBirth }),
      };
    }

    const res = await this.request<Record<string, unknown>>('POST', '/v3/session/', body);
    const sessionId = res.session_id;
    const url = res.url ?? res.verification_url;
    if (typeof sessionId !== 'string' || typeof url !== 'string') {
      throw new DiditApiError(502, { message: 'Create-session response has no session_id or url.', response: res });
    }
    return {
      provider: this.name,
      providerSessionId: sessionId,
      url,
      status: normalizeStatus(res.status).status,
      expiresAt: toIso(res.expires_at),
    };
  }

  async getResult(providerSessionId: string): Promise<IdentityVerificationResult> {
    const decision = await this.request<Record<string, unknown>>(
      'GET',
      `/v3/session/${encodeURIComponent(providerSessionId)}/decision/`,
    );
    return normalizeDecision(decision, providerSessionId);
  }

  async deleteSessionData(providerSessionId: string): Promise<void> {
    await this.request('DELETE', `/v3/session/${encodeURIComponent(providerSessionId)}/delete/`, {
      deletion_instruction: 'privacy_erasure',
    });
  }

  /**
   * Checks the `X-Signature` (or `X-Signature-Previous` during a secret
   * rotation): HMAC-SHA256 of the exact raw body, hex-encoded, compared in
   * constant time. Then checks freshness using the signed body `timestamp`
   * (the `X-Timestamp` header is not covered by this signature, so it is only
   * used as a fallback and must also be fresh when present).
   */
  async verifyWebhook(request: KycWebhookRequest): Promise<boolean> {
    try {
      const raw = toBuffer(request.rawBody);
      const provided = [header(request.headers, 'x-signature'), header(request.headers, 'x-signature-previous')].filter(
        (s): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s.trim()),
      );
      if (provided.length === 0) return false;

      const signed = this.secrets.some((secret) => {
        const expected = createHmac('sha256', secret).update(raw).digest();
        return provided.some((sig) => {
          const got = Buffer.from(sig.trim().toLowerCase(), 'hex');
          return got.length === expected.length && timingSafeEqual(got, expected);
        });
      });
      if (!signed) return false;

      const nowSec = Math.floor(this.now().getTime() / 1000);
      const fresh = (ts: number | undefined) => ts !== undefined && Math.abs(nowSec - ts) <= this.tolerance;

      const headerTs = toEpochSeconds(header(request.headers, 'x-timestamp'));
      if (headerTs !== undefined && !fresh(headerTs)) return false;

      const body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      const bodyTs = toEpochSeconds(body.timestamp);
      return bodyTs !== undefined ? fresh(bodyTs) : fresh(headerTs);
    } catch {
      return false;
    }
  }

  parseWebhook(request: KycWebhookRequest): KycWebhookEvent {
    const body = JSON.parse(toBuffer(request.rawBody).toString('utf8')) as Record<string, unknown>;
    const sessionId = body.session_id;
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new Error('Didit webhook has no session_id. Subscribe the destination to session status events only.');
    }
    const status = normalizeStatus(body.status).status;
    const occurredAt = toIso(body.timestamp) ?? toIso(body.created_at) ?? this.now().toISOString();
    const eventId =
      typeof body.event_id === 'string' && body.event_id
        ? body.event_id
        : `${sessionId}:${String(body.status)}:${String(body.timestamp ?? body.created_at ?? '')}`;
    return {
      provider: this.name,
      eventId,
      providerSessionId: sessionId,
      referenceId: typeof body.vendor_data === 'string' ? body.vendor_data : undefined,
      status,
      occurredAt,
    };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'x-api-key': this.options.apiKey,
        accept: 'application/json',
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      /* keep text */
    }
    if (!res.ok) {
      const retry = Number(res.headers.get('retry-after'));
      throw new DiditApiError(res.status, parsed, Number.isFinite(retry) && retry > 0 ? retry : undefined);
    }
    return parsed as T;
  }
}
