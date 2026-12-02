import type { IdentityVerificationResult, KycSessionStatus } from '../schemas/identity.js';

export interface CreateKycSessionInput {
  /** The consuming application's own id for the person being verified. */
  referenceId: string;
  /** Where the provider sends the person after the hosted flow finishes. */
  returnUrl?: string;
  /** ISO 639-1 language for the hosted flow. */
  locale?: string;
  /** Details the provider should compare against the document. */
  expectedDetails?: {
    firstName?: string;
    lastName?: string;
    /** YYYY-MM-DD */
    dateOfBirth?: string;
  };
  /** Opaque values echoed back by the provider. */
  metadata?: Record<string, string>;
}

export interface KycSession {
  provider: string;
  providerSessionId: string;
  /** Hosted verification URL to send the person to. */
  url: string;
  status: KycSessionStatus;
  expiresAt?: string;
}

export interface KycWebhookRequest {
  /** The exact bytes received. Signature checks depend on them. */
  rawBody: Uint8Array | string;
  /** Header names in any case. */
  headers: Record<string, string | string[] | undefined>;
}

export interface KycWebhookEvent {
  provider: string;
  /** Provider's unique event id, for idempotent processing. */
  eventId: string;
  providerSessionId: string;
  referenceId?: string;
  status: KycSessionStatus;
  occurredAt: string;
}

/**
 * Provider-agnostic identity verification (KYC).
 *
 * Implement this interface to add a provider. The Didit adapter
 * (@blueolive/sentinel-provider-didit) is the first, example implementation.
 *
 * Results describe identity only. They never establish delegated authority.
 */
export interface IKYC {
  /** Stable provider name, e.g. 'didit'. */
  readonly name: string;

  /** Start a hosted verification session for one person. */
  createSession(input: CreateKycSessionInput): Promise<KycSession>;

  /** Fetch and normalize the current result of a session. */
  getResult(providerSessionId: string): Promise<IdentityVerificationResult>;

  /** Check that a webhook really came from the provider. Must not throw on bad input. */
  verifyWebhook(request: KycWebhookRequest): Promise<boolean>;

  /** Normalize a webhook that has already passed verifyWebhook. */
  parseWebhook(request: KycWebhookRequest): KycWebhookEvent;

  /** Ask the provider to erase the session's personal data. */
  deleteSessionData(providerSessionId: string): Promise<void>;
}
