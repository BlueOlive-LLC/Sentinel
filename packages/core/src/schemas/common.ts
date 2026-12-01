import { z } from 'zod';

/** Version of the Sentinel record format. Bump on breaking schema changes. */
export const SCHEMA_VERSION = '0.1.0' as const;

export const IsoDateTime = z.iso.datetime({ offset: true });

/**
 * A reference to an entity in the consuming application. Sentinel never owns
 * participants or people; it only refers to them by the consumer's own ids.
 */
export const SubjectRef = z
  .object({
    type: z.enum(['person', 'participant']),
    id: z.string().min(1),
  })
  .meta({ description: "Reference to a person or participant held by the consuming application." });
export type SubjectRef = z.infer<typeof SubjectRef>;

/** Who performed or recorded a verification. */
export const Actor = z
  .object({
    type: z.enum(['system', 'person', 'provider']),
    id: z.string().min(1),
    displayName: z.string().optional(),
  })
  .meta({ description: 'The system, person or provider that performed or recorded a step.' });
export type Actor = z.infer<typeof Actor>;

/**
 * A pointer to supporting evidence. Sentinel stores references, not the
 * evidence itself (documents, images, videos stay where the consumer keeps them).
 */
export const EvidenceReference = z
  .object({
    kind: z.enum([
      'provider_session',
      'document',
      'registry_record',
      'attestation',
      'signed_consent',
      'email',
      'url',
      'other',
    ]),
    ref: z.string().min(1).meta({ description: "Opaque id or URI in the consumer's or provider's storage." }),
    source: z.string().optional().meta({ description: "Where the evidence came from, e.g. 'didit', 'irs-cp575'." }),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional()
      .meta({ description: 'Hex SHA-256 of the evidence file, for tamper detection.' }),
    description: z.string().optional(),
    capturedAt: IsoDateTime.optional(),
  })
  .meta({ description: 'Reference to supporting evidence. The evidence itself is not stored by Sentinel.' });
export type EvidenceReference = z.infer<typeof EvidenceReference>;

/**
 * Result of a single check. Sentinel reports outcomes and findings; the
 * consuming application makes the final approval or rejection decision.
 */
export const Outcome = z.enum(['passed', 'failed', 'inconclusive', 'pending']);
export type Outcome = z.infer<typeof Outcome>;

export const Finding = z
  .object({
    code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    severity: z.enum(['info', 'warning', 'critical']),
    message: z.string(),
  })
  .meta({ description: 'A machine-readable observation produced by a check.' });
export type Finding = z.infer<typeof Finding>;

/** Derive an outcome from findings: any critical -> failed, any warning -> inconclusive. */
export function outcomeFromFindings(findings: readonly Finding[]): Outcome {
  if (findings.some((f) => f.severity === 'critical')) return 'failed';
  if (findings.some((f) => f.severity === 'warning')) return 'inconclusive';
  return 'passed';
}
