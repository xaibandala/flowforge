import type { WorkflowGraph } from '@flowforge/shared-types';

export interface Tag {
  id: string;
  name: string;
  color: string;
}
export interface WorkflowSummary {
  id: string;
  name: string;
  description: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  hasUnpublishedChanges: boolean;
  publishedVersion: { id: string; versionNumber: number } | null;
  tags: Tag[];
  triggerTypes: string[];
  createdAt: string;
  updatedAt: string;
}
export interface Workflow extends WorkflowSummary {
  draftGraph: WorkflowGraph;
  draftRevision: number;
  createdBy: string | null;
  updatedBy: string | null;
}
export interface Version {
  id: string;
  versionNumber: number;
  changeNote: string | null;
  publishedBy: string | null;
  createdAt: string;
  isCurrent: boolean;
}
