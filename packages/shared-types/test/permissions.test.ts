import { describe, expect, it } from 'vitest';
import {
  ASSIGNABLE_ROLES,
  canAssignRole,
  canManageMember,
  hasPermission,
  WORKSPACE_ROLES,
} from '../src/index.js';

describe('hasPermission', () => {
  it('matches the role table in the API specification', () => {
    expect(hasPermission('VIEWER', 'workflows.read')).toBe(true);
    expect(hasPermission('VIEWER', 'workflows.write')).toBe(false);
    expect(hasPermission('EDITOR', 'members.manage')).toBe(false);
    expect(hasPermission('ADMIN', 'members.manage')).toBe(true);
    expect(hasPermission('ADMIN', 'workspace.delete')).toBe(false);
    expect(hasPermission('OWNER', 'workspace.delete')).toBe(true);
    expect(hasPermission('EDITOR', 'audit.read')).toBe(false);
  });

  it('gives the owner every permission', () => {
    for (const permission of [
      'workspace.update',
      'members.manage',
      'workflows.publish',
      'audit.read',
    ] as const) {
      expect(hasPermission('OWNER', permission)).toBe(true);
    }
  });
});

describe('canManageMember', () => {
  it('never allows changing the owner', () => {
    for (const actor of WORKSPACE_ROLES) expect(canManageMember(actor, 'OWNER')).toBe(false);
  });

  it('lets admins manage only editors and viewers', () => {
    expect(canManageMember('ADMIN', 'EDITOR')).toBe(true);
    expect(canManageMember('ADMIN', 'VIEWER')).toBe(true);
    expect(canManageMember('ADMIN', 'ADMIN')).toBe(false);
    expect(canManageMember('OWNER', 'ADMIN')).toBe(true);
  });

  it('does not let editors or viewers manage anyone', () => {
    for (const target of ASSIGNABLE_ROLES) {
      expect(canManageMember('EDITOR', target)).toBe(false);
      expect(canManageMember('VIEWER', target)).toBe(false);
    }
  });
});

describe('canAssignRole', () => {
  it('lets only the owner grant admin', () => {
    expect(canAssignRole('OWNER', 'ADMIN')).toBe(true);
    expect(canAssignRole('ADMIN', 'ADMIN')).toBe(false);
    expect(canAssignRole('ADMIN', 'EDITOR')).toBe(true);
    expect(canAssignRole('EDITOR', 'VIEWER')).toBe(false);
  });
});
