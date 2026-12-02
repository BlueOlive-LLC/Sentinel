import type { Finding } from '../schemas/common.js';
import type { BusinessIdentifier } from '../schemas/business.js';

/**
 * A network's rules for business identifiers (which schemes are allowed and
 * how values are represented), kept separate from the generic registry so the
 * core stays network-neutral. Example: @blueolive/sentinel-profile-dbnalliance.
 */
export interface IdentifierPolicyProfile {
  /** Stable id, e.g. 'dbnalliance-identifiers'. */
  readonly id: string;
  readonly name: string;
  /** Version of the source policy this profile implements. */
  readonly version: string;
  /** Citation of the source policy. */
  readonly source: string;
  evaluate(input: { scheme: string; value: string }): IdentifierPolicyResult;
}

export interface IdentifierPolicyResult {
  profile: { id: string; version: string };
  /** The scheme is recognized by the policy. */
  supported: boolean;
  /** No critical policy findings. */
  conforms: boolean;
  /** Identifier in the policy's representation (scheme as the policy spells it). */
  identifier: BusinessIdentifier;
  /** Policy findings plus any generic format findings, each labelled by its code. */
  findings: Finding[];
  /** conforms AND no critical generic format findings. */
  valid: boolean;
}
