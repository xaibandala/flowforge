import type { HandleSpec, NodeDefinition } from '@flowforge/node-sdk';
import {
  ValidationCode,
  type ValidationIssue,
  type ValidationResult,
  type WorkflowGraph,
  workflowGraphSchema,
} from '@flowforge/shared-types';
import {
  collectReferences,
  ExpressionSyntaxError,
  extractTemplateParts,
  parseExpression,
} from '../expressions/parser.js';
import { reachableFrom, topologicalSort, upstreamOf } from '../graph/topology.js';
import { cronError, isValidTimeZone } from './cron.js';

/** Looks up node definitions. The API and the editor pass the built-in registry. */
export interface NodeTypeRegistry {
  get(type: string): NodeDefinition | undefined;
}

export interface ValidateOptions {
  /**
   * `save`: structural checks only (§4.1); problems are warnings so drafts can be incomplete,
   * except corrupt graphs. `publish`: everything must be runnable (§4.2).
   */
  mode: 'save' | 'publish';
  /** Credential ID → credential type in this workspace. Omit to check only that slots are filled. */
  credentialTypes?: ReadonlyMap<string, string>;
}

type GraphNode = WorkflowGraph['nodes'][number];

/** Codes that make the stored graph unusable, so they are errors even in a draft. */
const ALWAYS_ERRORS = new Set<string>([
  ValidationCode.INVALID_GRAPH,
  ValidationCode.DUPLICATE_NODE_ID,
  ValidationCode.DUPLICATE_EDGE_ID,
  ValidationCode.INVALID_EDGE,
]);

export function nodeOutputHandles(definition: NodeDefinition, node: GraphNode): HandleSpec[] {
  const outputs =
    typeof definition.outputs === 'function' ? definition.outputs(node.config) : definition.outputs;
  return node.settings.onError === 'route'
    ? [...outputs, { id: 'error', label: 'Error' }]
    : [...outputs];
}

/** Validates a workflow graph (docs/engine/execution-engine.md §4). Same code in API and editor. */
export function validateWorkflowGraph(
  input: unknown,
  registry: NodeTypeRegistry,
  options: ValidateOptions,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const publish = options.mode === 'publish';
  const report = (
    code: ValidationCode,
    message: string,
    where: { nodeId?: string; edgeId?: string; path?: string } = {},
    severity?: 'error' | 'warning',
  ) => {
    issues.push({
      code,
      severity: severity ?? (publish || ALWAYS_ERRORS.has(code) ? 'error' : 'warning'),
      ...where,
      message,
    });
  };

  const parsed = workflowGraphSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      report(ValidationCode.INVALID_GRAPH, issue.message, { path: issue.path.join('.') });
    return { valid: false, issues };
  }
  const graph = parsed.data;

  // ---------------------------------------------------------------- §4.1 structure
  const nodesById = new Map<string, GraphNode>();
  const names = new Map<string, string>();
  for (const node of graph.nodes) {
    if (nodesById.has(node.id))
      report(ValidationCode.DUPLICATE_NODE_ID, `Node ID "${node.id}" is used more than once.`, {
        nodeId: node.id,
      });
    nodesById.set(node.id, node);
    const key = node.name.toLocaleLowerCase();
    if (names.has(key))
      report(ValidationCode.DUPLICATE_NODE_NAME, `Another node is already named "${node.name}".`, {
        nodeId: node.id,
        path: 'name',
      });
    names.set(key, node.id);
    const definition = registry.get(node.type);
    if (!definition || node.typeVersion > definition.typeVersion)
      report(
        ValidationCode.UNKNOWN_NODE_TYPE,
        `Unknown node type "${node.type}" version ${node.typeVersion}.`,
        { nodeId: node.id },
      );
  }

  const edgeIds = new Set<string>();
  const edgeKeys = new Set<string>();
  const validEdges: WorkflowGraph['edges'] = [];
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id))
      report(ValidationCode.DUPLICATE_EDGE_ID, `Edge ID "${edge.id}" is used more than once.`, {
        edgeId: edge.id,
      });
    edgeIds.add(edge.id);
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (!source || !target) {
      report(ValidationCode.INVALID_EDGE, 'The connection points to a node that does not exist.', {
        edgeId: edge.id,
      });
      continue;
    }
    const sourceDefinition = registry.get(source.type);
    const targetDefinition = registry.get(target.type);
    if (targetDefinition?.category === 'trigger') {
      report(ValidationCode.TRIGGER_INPUT, `Trigger "${target.name}" cannot have an input.`, {
        edgeId: edge.id,
        nodeId: target.id,
      });
      continue;
    }
    if (
      (sourceDefinition &&
        !nodeOutputHandles(sourceDefinition, source).some((h) => h.id === edge.sourceHandle)) ||
      (targetDefinition && !targetDefinition.inputs.some((h) => h.id === edge.targetHandle))
    ) {
      report(
        ValidationCode.INVALID_HANDLE,
        `The connection from "${source.name}" to "${target.name}" uses an output or input that does not exist.`,
        { edgeId: edge.id, nodeId: source.id },
      );
      continue;
    }
    const key = [edge.source, edge.sourceHandle, edge.target, edge.targetHandle].join('\u0000');
    if (edgeKeys.has(key)) {
      report(ValidationCode.DUPLICATE_EDGE, 'This connection already exists.', {
        edgeId: edge.id,
        nodeId: target.id,
      });
      continue;
    }
    edgeKeys.add(key);
    validEdges.push(edge);
  }

  for (const node of graph.nodes) {
    if (registry.get(node.type)?.type === 'merge') continue;
    const incoming = validEdges.filter((edge) => edge.target === node.id).length;
    if (incoming > 1)
      report(
        ValidationCode.MULTIPLE_INPUTS,
        `"${node.name}" has ${incoming} inputs. It fails if more than one is active at once; use a Merge node to combine branches.`,
        { nodeId: node.id },
        'warning',
      );
  }

  if (!publish) return finish(issues);

  // ---------------------------------------------------------------- §4.2 runnable
  const triggers = graph.nodes.filter((node) => registry.get(node.type)?.category === 'trigger');
  if (!triggers.length)
    report(ValidationCode.NO_TRIGGER, 'Add a trigger node so the workflow can start.');

  const { cycle } = topologicalSort(
    graph.nodes.map((node) => node.id),
    validEdges,
  );
  if (cycle.length) {
    const list = cycle.map((id) => `"${nodesById.get(id)!.name}"`).join(', ');
    for (const nodeId of cycle)
      report(ValidationCode.CYCLE_DETECTED, `These nodes form a loop: ${list}.`, { nodeId });
  }

  const reachable = reachableFrom(
    triggers.map((node) => node.id),
    validEdges,
  );
  for (const node of graph.nodes)
    if (triggers.length && !reachable.has(node.id))
      report(ValidationCode.UNREACHABLE_NODE, `"${node.name}" is not connected to any trigger.`, {
        nodeId: node.id,
      });

  for (const node of graph.nodes) {
    const definition = registry.get(node.type);
    if (!definition) continue;

    const config = definition.configSchema.safeParse(node.config);
    if (!config.success)
      for (const issue of config.error.issues)
        report(ValidationCode.INVALID_CONFIG, issue.message, {
          nodeId: node.id,
          path: ['config', ...issue.path.map(String)].join('.'),
        });

    for (const slot of definition.credentialSlots ?? []) {
      const credentialId = node.credentials[slot.name];
      const type = credentialId ? options.credentialTypes?.get(credentialId) : undefined;
      if (!credentialId) {
        if (slot.required)
          report(ValidationCode.INVALID_CREDENTIAL, `Choose a credential for "${slot.label}".`, {
            nodeId: node.id,
            path: `credentials.${slot.name}`,
          });
      } else if (options.credentialTypes && !slot.types.includes(type ?? ''))
        report(
          ValidationCode.INVALID_CREDENTIAL,
          `The credential for "${slot.label}" is missing or is not a ${slot.types.join(' or ')} credential.`,
          { nodeId: node.id, path: `credentials.${slot.name}` },
        );
    }

    if (definition.type === 'merge') {
      const inputs = new Set(
        validEdges.filter((edge) => edge.target === node.id).map((edge) => edge.targetHandle),
      );
      if (inputs.size < 2)
        report(ValidationCode.MERGE_INPUTS, `Connect at least 2 inputs to "${node.name}".`, {
          nodeId: node.id,
        });
    }

    if (definition.type === 'scheduleTrigger') {
      const cron = typeof node.config['cron'] === 'string' ? node.config['cron'] : '';
      const problem = cronError(cron);
      if (problem)
        report(ValidationCode.INVALID_SCHEDULE, problem, { nodeId: node.id, path: 'config.cron' });
      const timeZone = node.config['timezone'];
      if (typeof timeZone !== 'string' || !isValidTimeZone(timeZone))
        report(ValidationCode.INVALID_SCHEDULE, 'Enter a valid IANA time zone, such as UTC.', {
          nodeId: node.id,
          path: 'config.timezone',
        });
    }

    checkExpressions(node, graph, nodesById, validEdges, report);
  }

  return finish(issues);
}

function checkExpressions(
  node: GraphNode,
  graph: WorkflowGraph,
  nodesById: Map<string, GraphNode>,
  edges: WorkflowGraph['edges'],
  report: (
    code: ValidationCode,
    message: string,
    where: { nodeId?: string; path?: string },
  ) => void,
): void {
  let upstreamNames: Set<string> | undefined;
  const upstream = () =>
    (upstreamNames ??= new Set(
      [...upstreamOf(node.id, edges)].map((id) => nodesById.get(id)!.name.toLocaleLowerCase()),
    ));
  const allNames = new Set(graph.nodes.map((item) => item.name.toLocaleLowerCase()));

  for (const [path, text] of configStrings(node.config, 'config')) {
    let parts;
    try {
      parts = extractTemplateParts(text);
    } catch (error) {
      report(ValidationCode.EXPRESSION_SYNTAX, syntaxMessage(error), { nodeId: node.id, path });
      continue;
    }
    for (const part of parts) {
      let references;
      try {
        references = collectReferences(parseExpression(part.source));
      } catch (error) {
        report(ValidationCode.EXPRESSION_SYNTAX, syntaxMessage(error), { nodeId: node.id, path });
        continue;
      }
      const where = { nodeId: node.id, path };
      for (const root of references.unknownRoots)
        report(ValidationCode.EXPRESSION_REFERENCE, `Unknown variable "${root}".`, where);
      if (references.dynamicNodeAccess)
        report(
          ValidationCode.EXPRESSION_REFERENCE,
          'Use $node["Node name"] with a fixed node name.',
          where,
        );
      for (const name of references.nodes) {
        const key = name.toLocaleLowerCase();
        if (!allNames.has(key))
          report(ValidationCode.EXPRESSION_REFERENCE, `There is no node named "${name}".`, where);
        else if (!upstream().has(key))
          report(
            ValidationCode.EXPRESSION_REFERENCE,
            `"${name}" does not run before "${node.name}", so its output is not available here.`,
            where,
          );
      }
    }
  }
}

function syntaxMessage(error: unknown): string {
  if (error instanceof ExpressionSyntaxError) return `Expression error: ${error.message}.`;
  throw error;
}

/** Every string value in the config, with its dotted path. */
function* configStrings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value))
    for (const [index, item] of value.entries()) yield* configStrings(item, `${path}.${index}`);
  else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) yield* configStrings(item, `${path}.${key}`);
}

function finish(issues: ValidationIssue[]): ValidationResult {
  return { valid: !issues.some((issue) => issue.severity === 'error'), issues };
}
