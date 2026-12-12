import { z } from 'zod';

const graphIdSchema = z.string().min(1).max(100);
const jsonValueSchema: z.ZodType<unknown> = z.json();

export const workflowNodeSchema = z.object({
  id: graphIdSchema,
  type: z.string().min(1).max(100),
  typeVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(150),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  config: z.record(z.string(), jsonValueSchema),
  credentials: z.record(z.string(), z.string()),
  settings: z.object({
    timeoutMs: z.number().int().positive().optional(),
    retry: z
      .object({ maxAttempts: z.number().int().min(1).max(10), backoffMs: z.number().int().min(0) })
      .optional(),
    onError: z.enum(['fail', 'continue', 'route']).optional(),
  }),
});

export const workflowEdgeSchema = z.object({
  id: graphIdSchema,
  source: graphIdSchema,
  sourceHandle: graphIdSchema,
  target: graphIdSchema,
  targetHandle: graphIdSchema,
});

function utf8Bytes(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

export const workflowGraphSchema = z
  .object({
    schemaVersion: z.literal(1),
    nodes: z.array(workflowNodeSchema).max(200),
    edges: z.array(workflowEdgeSchema).max(2_000),
  })
  .refine((graph) => utf8Bytes(JSON.stringify(graph)) <= 2 * 1024 * 1024, {
    message: 'Workflow graph must be at most 2 MB',
  });
export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;

export const emptyWorkflowGraph: WorkflowGraph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'manual-trigger',
      type: 'manualTrigger',
      typeVersion: 1,
      name: 'Manual Trigger',
      position: { x: 0, y: 0 },
      config: {},
      credentials: {},
      settings: {},
    },
  ],
  edges: [],
};
