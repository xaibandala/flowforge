import { z } from 'zod';
import { workflowGraphSchema } from './graph.js';
import { offsetPaginationQuerySchema } from './pagination.js';

export const workflowStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']);
const tagIdsSchema = z
  .array(z.uuid())
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: 'Tag IDs must be unique',
  });
const nameSchema = z.string().trim().min(1).max(150);
const descriptionSchema = z.string().max(1000).nullable();
const revisionSchema = z.number().int().positive();

export const createWorkflowSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional(),
  tagIds: tagIdsSchema.optional(),
  graph: workflowGraphSchema.optional(),
});
export type CreateWorkflowRequest = z.infer<typeof createWorkflowSchema>;
export const duplicateWorkflowSchema = z.object({ name: nameSchema.optional() });

export const updateWorkflowSchema = z.object({
  expectedRevision: revisionSchema,
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  tagIds: tagIdsSchema.optional(),
  graph: workflowGraphSchema.optional(),
});
export type UpdateWorkflowRequest = z.infer<typeof updateWorkflowSchema>;

export const publishWorkflowSchema = z.object({
  expectedRevision: revisionSchema,
  changeNote: z.string().max(500).optional(),
});
export type PublishWorkflowRequest = z.infer<typeof publishWorkflowSchema>;
export const restoreVersionSchema = z.object({ expectedRevision: revisionSchema });

export const listWorkflowsQuerySchema = offsetPaginationQuerySchema.extend({
  search: z.string().max(100).optional(),
  status: z.union([workflowStatusSchema, z.array(workflowStatusSchema)]).optional(),
  tagId: z.union([z.uuid(), z.array(z.uuid())]).optional(),
  sort: z.enum(['updatedAt', 'name', 'createdAt']).default('updatedAt'),
});
export type ListWorkflowsQuery = z.infer<typeof listWorkflowsQuerySchema>;

export const createTagSchema = z.object({
  name: z.string().trim().min(1).max(50),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});
export const updateTagSchema = createTagSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0);
