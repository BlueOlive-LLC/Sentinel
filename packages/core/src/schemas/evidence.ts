import { z } from 'zod';
import { Actor, EvidenceReference, Finding, IsoDateTime, Outcome, SCHEMA_VERSION, SubjectRef } from './common.js';

export const VerificationKind = z.enum([
  'identity',
  'delegated_authority',
  'consent',
  'business_identifier',
  'business_name',
  /** Combined name + identifier + evidence review (assessBusinessIdentity). */
  'business_identity',
]);
export type VerificationKind = z.infer<typeof VerificationKind>;

export const VerificationMethod = z.enum([
  'kyc_provider',
  'document_review',
  'registry_lookup',
  'attestation',
  'manual_review',
  'automated_rule',
]);
export type VerificationMethod = z.infer<typeof VerificationMethod>;

/**
 * An immutable, append-only record of one verification. Corrections are made
 * by appending a new record that `supersedes` the old one, so the full history
 * stays available for dispute investigation.
 */
export const VerificationRecord = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: z.string().min(1),
    kind: VerificationKind,
    subject: SubjectRef,
    method: VerificationMethod,
    provider: z.string().optional(),
    evidence: z.array(EvidenceReference),
    reviewer: Actor,
    verifiedAt: IsoDateTime,
    result: z.object({
      outcome: Outcome,
      findings: z.array(Finding),
      data: z.record(z.string(), z.unknown()).optional().meta({ description: 'Normalized, kind-specific result data.' }),
    }),
    supersedes: z.string().optional(),
    recordedAt: IsoDateTime,
  })
  .meta({ id: 'VerificationRecord', description: 'Immutable evidence and audit record of one verification.' });
export type VerificationRecord = z.infer<typeof VerificationRecord>;
