import { z } from 'zod';
import { emailSchema, userSchema } from './auth.js';
import { assignableRoleSchema, workspaceRoleSchema } from './permissions.js';

export const workspaceNameSchema = z.string().trim().min(1, 'Name is required').max(100);

// ---------------------------------------------------------------- Requests

export const createWorkspaceRequestSchema = z.object({ name: workspaceNameSchema });
export type CreateWorkspaceRequest = z.infer<typeof createWorkspaceRequestSchema>;

export const updateWorkspaceRequestSchema = z.object({ name: workspaceNameSchema.optional() });
export type UpdateWorkspaceRequest = z.infer<typeof updateWorkspaceRequestSchema>;

export const deleteWorkspaceRequestSchema = z.object({ confirmName: z.string().max(100) });
export type DeleteWorkspaceRequest = z.infer<typeof deleteWorkspaceRequestSchema>;

export const transferOwnershipRequestSchema = z.object({ memberId: z.string().min(1).max(36) });
export type TransferOwnershipRequest = z.infer<typeof transferOwnershipRequestSchema>;

export const listMembersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: workspaceRoleSchema.optional(),
});
export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;

export const updateMemberRequestSchema = z.object({ role: assignableRoleSchema });
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;

export const createInvitationRequestSchema = z.object({
  email: emailSchema,
  role: assignableRoleSchema,
});
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

// ---------------------------------------------------------------- Responses

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  isPersonal: z.boolean(),
  role: workspaceRoleSchema,
  createdAt: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const workspaceSummarySchema = workspaceSchema.extend({ memberCount: z.number() });
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const meResponseSchema = z.object({
  user: userSchema,
  workspaces: z.array(workspaceSummarySchema),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const memberSchema = z.object({
  id: z.string(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  role: workspaceRoleSchema,
  createdAt: z.string(),
});
export type Member = z.infer<typeof memberSchema>;

export const invitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: assignableRoleSchema,
  invitedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type Invitation = z.infer<typeof invitationSchema>;

export const invitationPreviewSchema = z.object({
  workspaceName: z.string(),
  invitedByName: z.string().nullable(),
  email: z.string(),
  role: assignableRoleSchema,
  expiresAt: z.string(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const acceptInvitationResponseSchema = z.object({
  workspace: workspaceSchema,
  role: workspaceRoleSchema,
});
export type AcceptInvitationResponse = z.infer<typeof acceptInvitationResponseSchema>;
