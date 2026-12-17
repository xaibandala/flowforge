import { builtInNodeTypes } from '@flowforge/nodes';
import { builtInExecutors } from '@flowforge/nodes/executors';
import type { HttpRequest, SafeHttpClient } from '@flowforge/node-sdk';
import { describe, expect, it } from 'vitest';
import {
  FakeClock,
  InMemoryExecutionStore,
  InMemoryNodeRegistry,
  RecordingEventPublisher,
  RecordingResumeScheduler,
} from '../src/testing/index.js';
import { WorkflowEngine } from '../src/index.js';
import { buildGraph, type EdgeSpec, type NodeSpec } from './fixtures/harness.js';

/** Runs a graph of real built-in nodes through the engine, with a fake HTTP client. */
async function runWorkflow(nodes: NodeSpec[], edges: EdgeSpec[], triggerData: unknown = {}) {
  const requests: HttpRequest[] = [];
  const http: SafeHttpClient = {
    async request(request) {
      requests.push(request);
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 42, items: [{ price: 5 }, { price: 7 }] }),
        url: request.url,
      };
    },
  };
  const store = new InMemoryExecutionStore();
  const engine = new WorkflowEngine({
    store,
    events: new RecordingEventPublisher(),
    registry: new InMemoryNodeRegistry(builtInNodeTypes, builtInExecutors),
    clock: new FakeClock(),
    scheduler: new RecordingResumeScheduler(),
    random: () => 0,
    http,
  });
  store.add({
    id: 'exec-1',
    workflowId: 'wf-1',
    workflowName: 'Orders',
    mode: 'MANUAL',
    graph: buildGraph(nodes, edges),
    triggerNodeId: nodes[0]![0],
    triggerData,
  });
  const status = await engine.run('exec-1');
  return { status, store, requests, node: (id: string) => store.node('exec-1', id) };
}

describe('built-in nodes in the engine', () => {
  it('runs trigger → HTTP → variables → IF → transform → merge with expressions', async () => {
    const { status, node, requests } = await runWorkflow(
      [
        ['start', 'manualTrigger'],
        [
          'fetch',
          'httpRequest',
          {
            method: 'POST',
            url: 'https://api.example.com/orders/{{ $trigger.orderId }}',
            headers: {},
            query: {},
            body: '{{ $trigger }}',
            responseType: 'json',
          },
        ],
        [
          'vars',
          'setVariables',
          { variables: [{ key: 'count', expression: '{{ length($input.body.items) }}' }] },
        ],
        [
          'check',
          'ifElse',
          {
            mode: 'all',
            conditions: [{ left: '{{ $vars.count }}', operator: 'greaterThan', right: '1' }],
          },
        ],
        [
          'many',
          'transformData',
          {
            mappings: [
              { outputPath: 'order.id', expression: '{{ $node["fetch"].output.body.id }}' },
              {
                outputPath: 'order.label',
                expression: 'Order {{ $node["fetch"].output.body.id }}',
              },
            ],
            keepInput: false,
          },
        ],
        ['few', 'logMessage', { level: 'info', message: 'only {{ $vars.count }}' }],
        ['join', 'merge', { mode: 'append' }],
      ],
      [
        ['start', 'fetch'],
        ['fetch', 'vars'],
        ['vars', 'check'],
        ['check', 'many', 'true'],
        ['check', 'few', 'false'],
        ['many', 'join', 'main', 'in_1'],
        ['few', 'join', 'main', 'in_2'],
      ],
      { orderId: 'A-7' },
    );

    expect(status).toBe('SUCCESS');
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.example.com/orders/A-7',
      body: '{"orderId":"A-7"}',
    });
    expect(node('vars')?.variables).toEqual({ count: 2 });
    expect(node('check')?.branches).toEqual(['true']);
    expect(node('few')?.status).toBe('SKIPPED');
    expect(node('join')?.output).toEqual([{ order: { id: 42, label: 'Order 42' } }]);
  });

  it('routes a node error to the Error Handler', async () => {
    const { status, node } = await runWorkflow(
      [
        ['start', 'manualTrigger'],
        [
          'parse',
          'jsonParser',
          { mode: 'parse', source: '{{ $trigger.raw }}' },
          { onError: 'route' },
        ],
        ['handle', 'errorHandler', { level: 'warn', output: { recovered: true } }],
      ],
      [
        ['start', 'parse'],
        ['parse', 'handle', 'error'],
      ],
      { raw: '{not json' },
    );
    expect(status).toBe('SUCCESS');
    expect(node('parse')).toMatchObject({ status: 'FAILED', error: { code: 'INVALID_JSON' } });
    expect(node('handle')).toMatchObject({ status: 'SUCCESS', output: { recovered: true } });
  });

  it('pauses on Delay and records the resume time', async () => {
    const { status, store } = await runWorkflow(
      [
        ['start', 'manualTrigger'],
        ['wait', 'delay', { mode: 'duration', durationMs: 60_000, until: '' }],
        ['after', 'logMessage', { level: 'info', message: 'done' }],
      ],
      [
        ['start', 'wait'],
        ['wait', 'after'],
      ],
    );
    expect(status).toBe('WAITING');
    expect(store.execution('exec-1')?.resumeAt).toBeInstanceOf(Date);
  });
});
