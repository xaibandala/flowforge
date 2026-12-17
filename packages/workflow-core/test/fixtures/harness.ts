import { type NodeDefinition, NodeError, type NodeExecutor } from '@flowforge/node-sdk';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { z } from 'zod';
import { type NodeState, type NodeStatus, WorkflowEngine } from '../../src/index.js';
import {
  FakeClock,
  InMemoryExecutionStore,
  InMemoryNodeRegistry,
  RecordingEventPublisher,
  RecordingResumeScheduler,
} from '../../src/testing/index.js';

/**
 * Fake node types for engine fixtures (docs/engine/execution-engine.md §8). Behavior comes
 * from each node's config, so a fixture is plain data.
 */
export interface FakeConfig {
  /** Output value (may contain expressions). Defaults to the input. */
  output?: unknown;
  branches?: string[];
  variables?: Record<string, unknown>;
  /** Throw this error on the first `times` attempts (every attempt when omitted). */
  fail?: { code: string; retryable?: boolean; times?: number };
  /** Never finish until aborted. */
  hang?: boolean;
}

const main = { id: 'main', label: 'Main' };
const anyConfig = z.record(z.string(), z.unknown());
const define = (type: string, overrides: Partial<NodeDefinition> = {}): NodeDefinition => ({
  type,
  typeVersion: 1,
  category: 'action',
  displayName: type,
  description: type,
  icon: 'box',
  inputs: [main],
  outputs: [main],
  configSchema: anyConfig,
  defaultConfig: {},
  fields: [],
  ...overrides,
});

export function createHarness() {
  const calls: string[] = [];
  const attempts = new Map<string, number>();

  const fake: NodeExecutor = {
    type: 'fake',
    async execute(context) {
      const config = context.config as FakeConfig & { name: string };
      calls.push(config.name);
      const attempt = (attempts.get(config.name) ?? 0) + 1;
      attempts.set(config.name, attempt);
      context.log.info(`ran ${config.name}`);
      if (config.hang)
        await new Promise((_, reject) =>
          context.signal.addEventListener('abort', () => reject(context.signal.reason as Error)),
        );
      if (config.fail && attempt <= (config.fail.times ?? Infinity))
        throw new NodeError(config.fail.code, `${config.name} failed`, config.fail.retryable);
      return {
        kind: 'success',
        output: 'output' in config ? config.output : context.input,
        branches: config.branches,
        variables: config.variables,
      };
    },
  };

  const merge: NodeExecutor = {
    type: 'merge',
    async execute({ config, input, connectedInputs }) {
      const inputs = input as Record<string, unknown>;
      const handles = Object.keys(inputs).sort();
      switch ((config as { mode: string }).mode) {
        case 'append':
          return { kind: 'success', output: handles.map((handle) => inputs[handle]) };
        case 'requireAll': {
          const missing = connectedInputs.filter((handle) => !(handle in inputs));
          if (missing.length)
            throw new NodeError('MERGE_INPUT_MISSING', `Inactive inputs: ${missing.join(', ')}`);
          return { kind: 'success', output: inputs };
        }
        default:
          return { kind: 'success', output: inputs };
      }
    },
  };

  const delay: NodeExecutor = {
    type: 'delay',
    async execute({ config, input, resumeState }) {
      if (resumeState === undefined)
        return {
          kind: 'wait',
          resumeAt: new Date((config as { until: string }).until),
          state: { waited: true },
        };
      return { kind: 'success', output: input };
    },
  };

  const trigger: NodeExecutor = {
    type: 'trigger',
    async execute({ input }) {
      return { kind: 'success', output: input };
    },
  };

  const registry = new InMemoryNodeRegistry(
    [
      define('trigger', { category: 'trigger', inputs: [] }),
      define('fake', {
        outputs: (config) =>
          ((config['branches'] as string[] | undefined) ?? ['main']).map((id) => ({
            id,
            label: id,
          })),
      }),
      define('merge', {
        category: 'logic',
        inputs: [1, 2, 3].map((n) => ({ id: `in_${n}`, label: `Input ${n}` })),
        configSchema: z.object({ mode: z.enum(['append', 'object', 'requireAll']) }),
      }),
      define('delay', { configSchema: z.object({ until: z.string() }) }),
    ],
    [fake, merge, delay, trigger],
  );

  const store = new InMemoryExecutionStore();
  const events = new RecordingEventPublisher();
  const clock = new FakeClock();
  const scheduler = new RecordingResumeScheduler();
  const engine = new WorkflowEngine({ store, events, registry, clock, scheduler, random: () => 0 });

  return { calls, attempts, store, events, clock, scheduler, engine, registry };
}

export type Harness = ReturnType<typeof createHarness>;

/** `[name, type, config?, settings?]`; the node ID is the name. */
export type NodeSpec = [
  name: string,
  type: string,
  config?: Record<string, unknown>,
  settings?: WorkflowGraph['nodes'][number]['settings'],
];
/** `[source, target, sourceHandle = 'main', targetHandle = 'main']`. */
export type EdgeSpec = [
  source: string,
  target: string,
  sourceHandle?: string,
  targetHandle?: string,
];

export function buildGraph(nodes: NodeSpec[], edges: EdgeSpec[]): WorkflowGraph {
  return {
    schemaVersion: 1,
    nodes: nodes.map(([name, type, config = {}, settings = {}], index) => ({
      id: name,
      type,
      typeVersion: 1,
      name,
      // Canvas order matches the list order, so ties in the topological sort are predictable.
      position: { x: 0, y: index * 100 },
      config: type === 'fake' ? { name, ...config } : config,
      credentials: {},
      settings,
    })),
    edges: edges.map(([source, target, sourceHandle = 'main', targetHandle = 'main'], index) => ({
      id: `e${index}`,
      source,
      target,
      sourceHandle,
      targetHandle,
    })),
  };
}

export interface Fixture {
  name: string;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  trigger?: string;
  triggerData?: unknown;
  expected: {
    status: string;
    nodes: Record<string, NodeStatus>;
    outputs?: Record<string, unknown>;
    calls?: string[];
    error?: string;
  };
}

export function addExecution(
  harness: Harness,
  fixture: Pick<Fixture, 'nodes' | 'edges' | 'trigger' | 'triggerData'>,
  id = 'exec-1',
  nodeStates: NodeState[] = [],
) {
  harness.store.add(
    {
      id,
      workflowId: 'wf-1',
      workflowName: 'Fixture',
      mode: 'MANUAL',
      graph: buildGraph(fixture.nodes, fixture.edges),
      triggerNodeId: fixture.trigger ?? fixture.nodes[0]![0],
      triggerData: fixture.triggerData ?? { value: 1 },
    },
    nodeStates,
  );
  return id;
}
