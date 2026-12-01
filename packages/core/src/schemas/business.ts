import { z } from 'zod';
import { Finding } from './common.js';

/**
 * A business identifier with its scheme preserved, e.g.
 * { scheme: 'US:EIN', value: '123456789', raw: '12-3456789' }.
 */
export const BusinessIdentifier = z
  .object({
    scheme: z.string().min(1).meta({ description: "Canonical scheme id, e.g. 'US:EIN', 'GLN', 'DUNS'." }),
    value: z.string().min(1).meta({ description: 'Normalized value.' }),
    raw: z.string().optional().meta({ description: 'Value as originally supplied.' }),
  })
  .meta({ id: 'BusinessIdentifier', description: 'A business identifier with its scheme preserved.' });
export type BusinessIdentifier = z.infer<typeof BusinessIdentifier>;

export const IdentifierValidationResult = z.object({
  identifier: BusinessIdentifier,
  valid: z.boolean(),
  findings: z.array(Finding),
});
export type IdentifierValidationResult = z.infer<typeof IdentifierValidationResult>;
