import { z } from 'zod';

/** Codes produced by the workflow validator (docs/engine/execution-engine.md §4). */
export const ValidationCode = {
  // Structural (§4.1): warnings while saving a draft, errors when publishing.
  INVALID_GRAPH: 'INVALID_GRAPH',
  DUPLICATE_NODE_ID: 'DUPLICATE_NODE_ID',
  DUPLICATE_NODE_NAME: 'DUPLICATE_NODE_NAME',
  DUPLICATE_EDGE_ID: 'DUPLICATE_EDGE_ID',
  UNKNOWN_NODE_TYPE: 'UNKNOWN_NODE_TYPE',
  INVALID_EDGE: 'INVALID_EDGE',
  INVALID_HANDLE: 'INVALID_HANDLE',
  DUPLICATE_EDGE: 'DUPLICATE_EDGE',
  TRIGGER_INPUT: 'TRIGGER_INPUT',
  // Publish-time (§4.2).
  NO_TRIGGER: 'NO_TRIGGER',
  CYCLE_DETECTED: 'CYCLE_DETECTED',
  UNREACHABLE_NODE: 'UNREACHABLE_NODE',
  INVALID_CONFIG: 'INVALID_CONFIG',
  INVALID_CREDENTIAL: 'INVALID_CREDENTIAL',
  EXPRESSION_SYNTAX: 'EXPRESSION_SYNTAX',
  EXPRESSION_REFERENCE: 'EXPRESSION_REFERENCE',
  MERGE_INPUTS: 'MERGE_INPUTS',
  INVALID_SCHEDULE: 'INVALID_SCHEDULE',
  // Warning only.
  MULTIPLE_INPUTS: 'MULTIPLE_INPUTS',
} as const;
export type ValidationCode = (typeof ValidationCode)[keyof typeof ValidationCode];

export const validationIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['error', 'warning']),
  nodeId: z.string().optional(),
  edgeId: z.string().optional(),
  /** Dotted path inside the node, e.g. `config.url`. */
  path: z.string().optional(),
  message: z.string(),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const validationResultSchema = z.object({
  valid: z.boolean(),
  issues: z.array(validationIssueSchema),
});
export type ValidationResult = z.infer<typeof validationResultSchema>;
