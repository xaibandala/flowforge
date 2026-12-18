import { getNodeDefinition } from '@flowforge/nodes';
import type { NodeDefinition } from '@flowforge/node-sdk';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { describe, expect, it } from 'vitest';
import { type NodeTypeRegistry, validateWorkflowGraph } from '../src/index.js';

const registry: NodeTypeRegistry = { get: getNodeDefinition };
type Node = WorkflowGraph['nodes'][number];

let counter = 0;
function node(type: string, name: string, config?: Record<string, unknown>): Node {
  return {
    id: `n_${name.replace(/\W/g, '')}`,
    type,
    typeVersion: 1,
    name,
    position: { x: 0, y: 0 },
    config:
      config ??
      (JSON.parse(JSON.stringify(getNodeDefinition(type)?.defaultConfig ?? {})) as Record<
        string,
        unknown
      >),
    credentials: {},
    settings: {},
  };
}
function edge(source: Node, target: Node, sourceHandle = 'main', targetHandle = 'main') {
  return { id: `e_${++counter}`, source: source.id, sourceHandle, target: target.id, targetHandle };
}
function graph(nodes: Node[], edges: WorkflowGraph['edges'] = []): WorkflowGraph {
  return { schemaVersion: 1, nodes, edges };
}
const publish = (g: unknown, r = registry) => validateWorkflowGraph(g, r, { mode: 'publish' });
const codes = (g: unknown, r = registry) => publish(g, r).issues.map((issue) => issue.code);

const trigger = node('manualTrigger', 'Start');
const log = (name: string, message = 'hello') =>
  node('logMessage', name, { level: 'info', message });

describe('validateWorkflowGraph', () => {
  it('accepts a runnable workflow with upstream references', () => {
    const fetch = log('Fetch');
    const use = log('Use', 'Got {{ $node["Fetch"].output.id ?? $trigger.body }}');
    const result = publish(graph([trigger, fetch, use], [edge(trigger, fetch), edge(fetch, use)]));
    expect(result).toEqual({ valid: true, issues: [] });
  });

  it('INVALID_GRAPH: rejects graphs that fail the schema, even in a draft', () => {
    const result = validateWorkflowGraph({ schemaVersion: 2 }, registry, { mode: 'save' });
    expect(result.valid).toBe(false);
    expect(result.issues[0]).toMatchObject({ code: 'INVALID_GRAPH', severity: 'error' });
  });

  it('DUPLICATE_NODE_ID and INVALID_EDGE are errors even in a draft', () => {
    const other = { ...log('Other'), id: trigger.id };
    const result = validateWorkflowGraph(
      graph([trigger, other], [{ ...edge(trigger, other), target: 'missing' }]),
      registry,
      { mode: 'save' },
    );
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(['DUPLICATE_NODE_ID', 'INVALID_EDGE']);
  });

  it('DUPLICATE_EDGE_ID', () => {
    const a = log('A');
    const b = log('B');
    const first = edge(trigger, a);
    expect(codes(graph([trigger, a, b], [first, { ...edge(trigger, b), id: first.id }]))).toContain(
      'DUPLICATE_EDGE_ID',
    );
  });

  it('save mode reports structural problems as warnings', () => {
    const a = log('A');
    const result = validateWorkflowGraph(
      graph([trigger, a, { ...log('a'), id: 'n_dup' }], [edge(a, trigger)]),
      registry,
      { mode: 'save' },
    );
    expect(result.valid).toBe(true);
    expect(result.issues.map((issue) => [issue.code, issue.severity])).toEqual([
      ['DUPLICATE_NODE_NAME', 'warning'],
      ['TRIGGER_INPUT', 'warning'],
    ]);
  });

  it('DUPLICATE_NODE_NAME (case-insensitive)', () => {
    const a = log('Fetch');
    const b = { ...log('FETCH'), id: 'n_other' };
    expect(codes(graph([trigger, a, b], [edge(trigger, a), edge(trigger, b)]))).toEqual([
      'DUPLICATE_NODE_NAME',
    ]);
  });

  it('UNKNOWN_NODE_TYPE, including newer type versions', () => {
    const unknown = { ...node('teleport', 'Beam', {}) };
    const future = { ...log('Future'), typeVersion: 9 };
    const g = graph([trigger, unknown, future], [edge(trigger, unknown), edge(trigger, future)]);
    expect(codes(g).filter((code) => code === 'UNKNOWN_NODE_TYPE')).toHaveLength(2);
  });

  it('INVALID_HANDLE', () => {
    const condition = node('ifElse', 'Check');
    const a = log('A');
    const g = graph(
      [trigger, condition, a],
      [edge(trigger, condition), edge(condition, a, 'maybe')],
    );
    expect(codes(g)).toContain('INVALID_HANDLE');
  });

  it('accepts the error output only when onError is "route"', () => {
    const a: Node = { ...log('A'), settings: { onError: 'route' } };
    const handler = node('errorHandler', 'Handler');
    const g = graph([trigger, a, handler], [edge(trigger, a), edge(a, handler, 'error')]);
    expect(codes(g)).toEqual([]);
    a.settings = {};
    expect(codes(g)).toContain('INVALID_HANDLE');
  });

  it('DUPLICATE_EDGE', () => {
    const a = log('A');
    expect(codes(graph([trigger, a], [edge(trigger, a), edge(trigger, a)]))).toEqual([
      'DUPLICATE_EDGE',
    ]);
  });

  it('TRIGGER_INPUT', () => {
    const a = log('A');
    const g = graph([trigger, a], [edge(trigger, a), edge(a, trigger)]);
    expect(publish(g).issues[0]).toMatchObject({ code: 'TRIGGER_INPUT', nodeId: trigger.id });
  });

  it('NO_TRIGGER', () => {
    expect(codes(graph([log('A')]))).toEqual(['NO_TRIGGER']);
  });

  it('CYCLE_DETECTED lists only the nodes on the loop', () => {
    const a = log('A');
    const b = log('B');
    const c = log('C');
    const after = log('After');
    const g = graph(
      [trigger, a, b, c, after],
      [edge(trigger, a), edge(a, b), edge(b, c), edge(c, a, 'main'), edge(c, after)],
    );
    const cycle = publish(g).issues.filter((issue) => issue.code === 'CYCLE_DETECTED');
    expect(cycle.map((issue) => issue.nodeId)).toEqual([a.id, b.id, c.id]);
    expect(cycle[0]!.message).toContain('"A", "B", "C"');
  });

  it('UNREACHABLE_NODE', () => {
    const a = log('Lonely');
    expect(publish(graph([trigger, a])).issues[0]).toMatchObject({
      code: 'UNREACHABLE_NODE',
      nodeId: a.id,
    });
  });

  it('INVALID_CONFIG reports the field path', () => {
    const a = node('logMessage', 'A', { level: 'loud', message: 'x' });
    expect(publish(graph([trigger, a], [edge(trigger, a)])).issues[0]).toMatchObject({
      code: 'INVALID_CONFIG',
      nodeId: a.id,
      path: 'config.level',
    });
  });

  it('INVALID_CREDENTIAL: missing slot and wrong credential type', () => {
    const slack: NodeDefinition = {
      ...getNodeDefinition('logMessage')!,
      type: 'slack',
      credentialSlots: [{ name: 'auth', label: 'auth', types: ['slackApi'], required: true }],
    };
    const withSlack: NodeTypeRegistry = {
      get: (type) => (type === 'slack' ? slack : getNodeDefinition(type)),
    };
    const a = node('slack', 'Notify', { level: 'info', message: 'hi' });
    const g = graph([trigger, a], [edge(trigger, a)]);
    expect(codes(g, withSlack)).toEqual(['INVALID_CREDENTIAL']);

    a.credentials = { auth: 'c_1' };
    expect(codes(g, withSlack)).toEqual([]);
    const types = new Map([['c_1', 'smtp']]);
    expect(
      validateWorkflowGraph(g, withSlack, { mode: 'publish', credentialTypes: types }).issues[0],
    ).toMatchObject({ code: 'INVALID_CREDENTIAL', path: 'credentials.auth' });
  });

  it('EXPRESSION_SYNTAX', () => {
    const a = log('A', 'Hi {{ $trigger.body. }}');
    const b = log('B', 'Hi {{ $trigger.body');
    const g = graph([trigger, a, b], [edge(trigger, a), edge(trigger, b)]);
    expect(publish(g).issues).toMatchObject([
      { code: 'EXPRESSION_SYNTAX', nodeId: a.id, path: 'config.message' },
      { code: 'EXPRESSION_SYNTAX', nodeId: b.id, path: 'config.message' },
    ]);
  });

  it('EXPRESSION_REFERENCE: unknown, downstream, sibling and dynamic references', () => {
    const a = log('A', '{{ $node["Ghost"].output }}');
    const b = log('B', '{{ $node["C"].output }}');
    const c = log('C', '{{ $node[$vars.name].output }}');
    const d = log('D', '{{ secret }}');
    const g = graph(
      [trigger, a, b, c, d],
      [edge(trigger, a), edge(a, b), edge(b, c), edge(trigger, d)],
    );
    const issues = publish(g).issues;
    expect(issues.every((issue) => issue.code === 'EXPRESSION_REFERENCE')).toBe(true);
    expect(issues.map((issue) => issue.nodeId)).toEqual([a.id, b.id, c.id, d.id]);
  });

  it('MERGE_INPUTS', () => {
    const merge = node('merge', 'Join');
    const g = graph([trigger, merge], [edge(trigger, merge, 'main', 'in_1')]);
    expect(codes(g)).toEqual(['MERGE_INPUTS']);
  });

  it('INVALID_SCHEDULE: bad cron, seconds field, unknown time zone', () => {
    const schedule = (cron: string, timezone = 'UTC') =>
      codes(graph([node('scheduleTrigger', 'Every', { cron, timezone })]));
    expect(schedule('*/15 9-17 * * MON-FRI')).toEqual([]);
    expect(schedule('61 * * * *')).toEqual(['INVALID_SCHEDULE']);
    expect(schedule('* * * * * *')).toEqual(['INVALID_SCHEDULE']);
    expect(schedule('0 * * *')).toEqual(['INVALID_SCHEDULE']);
    expect(schedule('0 * * * *', 'Mars/Olympus')).toEqual(['INVALID_SCHEDULE']);
  });

  it('MULTIPLE_INPUTS is a warning and does not block publishing', () => {
    const condition = node('ifElse', 'Check');
    const join = log('Join');
    const g = graph(
      [trigger, condition, join],
      [edge(trigger, condition), edge(condition, join, 'true'), edge(condition, join, 'false')],
    );
    const result = publish(g);
    expect(result.valid).toBe(true);
    expect(result.issues).toMatchObject([{ code: 'MULTIPLE_INPUTS', severity: 'warning' }]);
  });
});
