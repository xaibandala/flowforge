import { z } from 'zod';

export const WORKSPACE_ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'] as const;
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

/** Roles that can be given by invitation or role change. Ownership is transferred instead. */
export const ASSIGNABLE_ROLES = ['ADMIN', 'EDITOR', 'VIEWER'] as const;
export const assignableRoleSchema = z.enum(ASSIGNABLE_ROLES);
export type AssignableRole = z.infer<typeof assignableRoleSchema>;

/**
 * Role → permission map (docs/api/api-specification.md §1.5). Lives in shared-types so the
 * API enforces it and the web app uses the same rules to show or hide actions.
 */
export const ROLE_PERMISSIONS = {
  'workspace.read': ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
  'workspace.update': ['OWNER', 'ADMIN'],
  'workspace.delete': ['OWNER'],
  'members.read': ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
  'members.manage': ['OWNER', 'ADMIN'],
  'workflows.read': ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
  'workflows.write': ['OWNER', 'ADMIN', 'EDITOR'],
  'workflows.publish': ['OWNER', 'ADMIN', 'EDITOR'],
  'executions.read': ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
  'executions.run': ['OWNER', 'ADMIN', 'EDITOR'],
  'credentials.read': ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
  'credentials.write': ['OWNER', 'ADMIN', 'EDITOR'],
  'audit.read': ['OWNER', 'ADMIN'],
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type Permission = keyof typeof ROLE_PERMISSIONS;

export function hasPermission(role: WorkspaceRole, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[permission] as readonly WorkspaceRole[]).includes(role);
}

/**
 * Whether `actor` may change or remove a member who has `target` role.
 * Owners manage everyone except themselves; Admins manage only Editors and Viewers.
 */
export function canManageMember(actor: WorkspaceRole, target: WorkspaceRole): boolean {
  if (target === 'OWNER') return false;
  if (actor === 'OWNER') return true;
  if (actor === 'ADMIN') return target === 'EDITOR' || target === 'VIEWER';
  return false;
}

/** Whether `actor` may give someone the `role` (by invitation or role change). */
export function canAssignRole(actor: WorkspaceRole, role: AssignableRole): boolean {
  if (actor === 'OWNER') return true;
  if (actor === 'ADMIN') return role !== 'ADMIN';
  return false;
}
