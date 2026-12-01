import { z } from 'zod';
import { Finding, IsoDateTime, Outcome } from './common.js';

/** Lifecycle of a provider verification session, normalized across providers. */
export const KycSessionStatus = z.enum([
  'pending',
  'in_progress',
  'in_review',
  'completed',
  'resubmission_required',
  'expired',
  'abandoned',
]);
export type KycSessionStatus = z.infer<typeof KycSessionStatus>;

export const IdentityCheckName = z.enum(['document', 'liveness', 'face_match']);
export type IdentityCheckName = z.infer<typeof IdentityCheckName>;

export const IdentityCheck = z.object({
  check: IdentityCheckName,
  outcome: Outcome,
  score: z.number().optional(),
  findings: z.array(Finding),
});
export type IdentityCheck = z.infer<typeof IdentityCheck>;

/**
 * Normalized result of identity (KYC) verification for one person.
 *
 * IMPORTANT: a passed identity result proves who a person is. It does NOT
 * prove that the person is authorized to act for a participant. See
 * DelegatedAuthority.
 */
export const IdentityVerificationResult = z
  .object({
    provider: z.string().min(1),
    providerSessionId: z.string().min(1),
    status: KycSessionStatus,
    outcome: Outcome,
    checks: z.array(IdentityCheck),
    person: z
      .object({
        firstName: z.string(),
        lastName: z.string(),
        dateOfBirth: z.iso.date(),
        documentType: z.string(),
        documentCountry: z.string().length(3).meta({ description: 'ISO 3166-1 alpha-3.' }),
        documentNumberLast4: z.string().max(4),
      })
      .partial()
      .optional()
      .meta({ description: 'Minimal extracted data. Full document numbers and images are not kept.' }),
    findings: z.array(Finding),
    completedAt: IsoDateTime.optional(),
  })
  .meta({ id: 'IdentityVerificationResult', description: 'Normalized identity (KYC) verification result.' });
export type IdentityVerificationResult = z.infer<typeof IdentityVerificationResult>;
