import { z } from 'zod';
import { Actor, EvidenceReference, IsoDateTime, SubjectRef } from './common.js';

/** Well-known authorization scopes. Consumers may use their own namespaced strings too. */
export const AuthorityScopes = {
  ENROLL_PARTICIPANT: 'participant:enroll',
  MANAGE_REGISTRATION: 'participant:manage',
  UPDATE_PARTICIPANT_DATA: 'participant:update',
  REVOKE_PARTICIPANT: 'participant:revoke',
  SEND_DOCUMENTS: 'documents:send',
  RECEIVE_DOCUMENTS: 'documents:receive',
} as const;

export const AuthorityBasis = z.enum([
  'legal_representative',
  'officer',
  'owner',
  'employee',
  'power_of_attorney',
  'board_resolution',
  'agent_agreement',
  'other',
]);
export type AuthorityBasis = z.infer<typeof AuthorityBasis>;

const Party = z.object({
  type: z.enum(['person', 'organization']),
  id: z.string().min(1).optional().meta({ description: "Consumer's id for the party, when known." }),
  name: z.string().min(1),
  role: z.string().optional().meta({ description: "e.g. 'CEO', 'Managing Member', 'Access Point Provider'." }),
});

/**
 * Records that a grantor authorized a grantee (a representative or an agent)
 * to act for a participant within a given scope.
 */
export const DelegatedAuthority = z
  .object({
    id: z.string().min(1),
    participant: SubjectRef.refine((s) => s.type === 'participant', 'participant must be a participant reference'),
    grantor: Party.meta({ description: 'Who authorized the enrollment or representation.' }),
    grantee: Party.meta({ description: 'The representative or agent who is authorized.' }),
    basis: AuthorityBasis,
    scope: z.array(z.string().min(1)).min(1),
    validFrom: IsoDateTime,
    validUntil: IsoDateTime.optional(),
    evidence: z.array(EvidenceReference).meta({ description: 'Supporting evidence. An empty list is flagged.' }),
    recordedAt: IsoDateTime,
    recordedBy: Actor,
    revokedAt: IsoDateTime.optional(),
  })
  .meta({ id: 'DelegatedAuthority', description: 'Who authorized whom to act for a participant, and within what scope.' });
export type DelegatedAuthority = z.infer<typeof DelegatedAuthority>;

export const ConsentMethod = z.enum(['electronic_signature', 'checkbox', 'written', 'recorded_verbal', 'other']);

/** Consent given by a person or participant for a stated purpose. */
export const ConsentRecord = z
  .object({
    id: z.string().min(1),
    subject: SubjectRef,
    givenBy: Party,
    purpose: z.string().min(1).meta({ description: "e.g. 'identity_verification', 'network_enrollment'." }),
    policyRef: z.string().optional().meta({ description: 'Version or URI of the text the subject agreed to.' }),
    method: ConsentMethod,
    givenAt: IsoDateTime,
    withdrawnAt: IsoDateTime.optional(),
    evidence: z.array(EvidenceReference),
  })
  .meta({ id: 'ConsentRecord', description: 'Consent given for a stated purpose, with evidence.' });
export type ConsentRecord = z.infer<typeof ConsentRecord>;
