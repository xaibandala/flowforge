import { z } from 'zod';
import { offsetPaginationQuerySchema } from './pagination.js';

/** C1 `GET {ws}/credentials`. */
export const listCredentialsQuerySchema = offsetPaginationQuerySchema.extend({
  type: z.string().max(64).optional(),
  search: z.string().max(100).optional(),
});
export type ListCredentialsQuery = z.infer<typeof listCredentialsQuerySchema>;

/** Field values as typed in the form; the credential type's schema checks them. */
const credentialData = z.record(
  z.string().max(64),
  z.union([z.string().max(10_000), z.number(), z.boolean()]),
);

/** C2 */
export const createCredentialSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.string().min(1).max(64),
  data: credentialData,
});
export type CreateCredentialRequest = z.infer<typeof createCredentialSchema>;

/** C4: fields left out of `data` keep their stored value. */
export const updateCredentialSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    data: credentialData.optional(),
  })
  .refine((body) => body.name !== undefined || body.data !== undefined, {
    message: 'Change the name or at least one field.',
  });
export type UpdateCredentialRequest = z.infer<typeof updateCredentialSchema>;

/** Never carries secret values (api spec §3.11). */
export interface CredentialDto {
  id: string;
  name: string;
  type: string;
  createdBy: { id: string; name: string } | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  usedBy?: { workflowId: string; name: string }[];
  /** C3: which fields hold a value, so the form can say "unchanged". */
  fields?: { name: string; isSet: boolean }[];
}

export interface CredentialTestResponse {
  ok: boolean;
  testable: boolean;
  message: string;
}
