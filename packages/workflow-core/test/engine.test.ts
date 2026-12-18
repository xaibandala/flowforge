import { describe, expect, it } from 'vitest';
import { createRetryStates, planExecution } from '../src/index.js';
import { addExecution, buildGraph, createHarness, type Fixture } from './fixtures/harness.js';
import { fixtures } from './fixtures/workflows.js';

describe('engine fixtures', () => {
  it.each(fixtures.map((fixture) => [fixture.name, fixture] as const))('%s', async (_, fixture) => {
    const harness = createHarness();
    const id = addExecution(harness, fixture);
    const status = await harness.engine.run(id);

    expect(status).toBe(fixture.expected.status);
    expect(harness.store.statuses(id)).toEqual(fixture.expected.nodes);
    for (const [name, output] of Object.entries(fixture.expected.outputs ?? {}))
      expect(harness.store.node(id, name)?.output, name).toEqual(output);
    if (fixture.expected.calls) expect(harness.calls).toEqual(fixture.expected.calls);
    if (fixture.expected.error)
      expect(harness.store.execution(id).error?.code).toBe(fixture.expected.error);
  });
});

const linear: Pick<Fixture, 'nodes' | 'edges'> = {
  nodes: [
    ['Start', 'trigger'],
    ['A', 'fake'],
    ['B', 'fake'],
    ['C', 'fake'],
  ],
  edges: [
    ['Start', 'A'],
    ['A', 'B'],
    ['B', 'C'],
  ],
};

describe('engine behavior', () => {
  it('runs each node once and publishes events with increasing seq after saving', async () => {
    const harness = createHarness();
    const id = addExecution(harness, linear);
    const saved: string[] = [];
    const save = harness.store.saveNode.bind(harness.store);
    harness.store.saveNode = async (executionId, state) => {
      await save(executionId, state);
      saved.push(`${state.nodeId}:${state.status}`);
    };
    expect(await harness.engine.run(id)).toBe('SUCCESS');

    const seqs = harness.events.events.map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
    for (const event of harness.events.events)
      if (event.type === 'node:updated' && event.status !== 'RUNNING')
        expect(saved).toContain(`${event.nodeId}:${event.status}`);
    expect(harness.events.events.at(0)).toMatchObject({
      type: 'execution:updated',
      status: 'RUNNING',
    });
    expect(harness.events.events.at(-1)).toMatchObject({
      type: 'execution:updated',
      status: 'SUCCESS',
    });
    expect(harness.events.events.filter((e) => e.type === 'execution:log')).toHaveLength(3);
    expect(harness.store.execution(id).finishedAt).toBeInstanceOf(Date);
  });

  it('does not run an execution it cannot claim', async () => {
    const harness = createHarness();
    const id = addExecution(harness, linear);
    harness.store.execution(id).status = 'RUNNING';
    expect(await harness.engine.run(id)).toBeNull();
    expect(await harness.engine.run('missing')).toBeNull();
    expect(harness.calls).toEqual([]);
  });

  it.each([1, 2, 3, 4])(
    'crash and redelivery after node %i: no SUCCESS node runs twice',
    async (crashAfter) => {
      const harness = createHarness();
      const id = addExecution(harness, linear);
      const save = harness.store.saveNode.bind(harness.store);
      let successes = 0;
      harness.store.saveNode = async (executionId, state) => {
        await save(executionId, state);
        if (state.status === 'SUCCESS' && ++successes === crashAfter)
          throw new Error('worker crashed');
      };
      await expect(harness.engine.run(id)).rejects.toThrow('worker crashed');

      // Reconciliation requeues the stuck execution; BullMQ delivers it again.
      harness.store.saveNode = save;
      harness.store.execution(id).status = 'QUEUED';
      expect(await harness.engine.run(id)).toBe('SUCCESS');
      expect(harness.calls).toEqual(['A', 'B', 'C']);
    },
  );

  it('reruns a node left RUNNING by a crash before its result was saved', async () => {
    const harness = createHarness();
    const id = addExecution(harness, linear);
    const save = harness.store.saveNode.bind(harness.store);
    harness.store.saveNode = async (executionId, state) => {
      if (state.nodeId === 'B' && state.status === 'SUCCESS') throw new Error('worker crashed');
      await save(executionId, state);
    };
    await expect(harness.engine.run(id)).rejects.toThrow();
    harness.store.saveNode = save;
    // The execution is still RUNNING: a normal delivery must not take it, a recovery must.
    expect(harness.store.execution(id).status).toBe('RUNNING');
    expect(await harness.engine.run(id)).toBeNull();
    expect(await harness.engine.run(id, { recover: true })).toBe('SUCCESS');
    expect(harness.calls).toEqual(['A', 'B', 'B', 'C']);
    expect(harness.store.node(id, 'B')?.attempt).toBe(2);
  });

  it('waits on a Delay node, then resumes without rerunning finished nodes', async () => {
    const harness = createHarness();
    const id = addExecution(harness, {
      nodes: [
        ['Start', 'trigger'],
        ['A', 'fake'],
        ['Wait', 'delay', { until: '2026-01-02T00:00:00Z' }],
        ['B', 'fake'],
      ],
      edges: [
        ['Start', 'A'],
        ['A', 'Wait'],
        ['Wait', 'B'],
      ],
    });

    expect(await harness.engine.run(id)).toBe('WAITING');
    expect(harness.store.node(id, 'Wait')).toMatchObject({
      status: 'WAITING',
      resumeState: { waited: true },
    });
    expect(harness.store.execution(id)).toMatchObject({
      status: 'WAITING',
      resumeAt: new Date('2026-01-02T00:00:00Z'),
    });
    expect(harness.scheduler.scheduled).toEqual([
      { executionId: id, resumeAt: new Date('2026-01-02T00:00:00Z') },
    ]);
    expect(harness.store.statuses(id)['B']).toBe('PENDING');

    expect(await harness.engine.run(id)).toBe('SUCCESS');
    expect(harness.calls).toEqual(['A', 'B']);
    expect(harness.store.node(id, 'Wait')?.output).toEqual({ value: 1 });
  });

  it('cancels mid-run through the abort signal', async () => {
    const harness = createHarness();
    const id = addExecution(harness, {
      nodes: [
        ['Start', 'trigger'],
        ['Slow', 'fake', { hang: true }],
        ['After', 'fake'],
      ],
      edges: [
        ['Start', 'Slow'],
        ['Slow', 'After'],
      ],
    });
    const controller = new AbortController();
    const running = harness.engine.run(id, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    expect(await running).toBe('CANCELLED');
    expect(harness.store.statuses(id)).toEqual({
      Start: 'SUCCESS',
      Slow: 'CANCELLED',
      After: 'CANCELLED',
    });
  });

  it('cancels between nodes when a cancel was requested', async () => {
    const harness = createHarness();
    const id = addExecution(harness, linear);
    const save = harness.store.saveNode.bind(harness.store);
    harness.store.saveNode = async (executionId, state) => {
      await save(executionId, state);
      if (state.nodeId === 'A' && state.status === 'SUCCESS')
        harness.store.cancelRequested.add(executionId);
    };
    expect(await harness.engine.run(id)).toBe('CANCELLED');
    expect(harness.store.statuses(id)).toEqual({
      Start: 'SUCCESS',
      A: 'SUCCESS',
      B: 'CANCELLED',
      C: 'CANCELLED',
    });
  });

  it('cancels during a retry backoff', async () => {
    const harness = createHarness();
    const id = addExecution(harness, {
      nodes: [
        ['Start', 'trigger'],
        [
          'Flaky',
          'fake',
          { fail: { code: 'E', retryable: true } },
          { retry: { maxAttempts: 3, backoffMs: 1000 } },
        ],
      ],
      edges: [['Start', 'Flaky']],
    });
    const controller = new AbortController();
    const delay = harness.clock.delay.bind(harness.clock);
    harness.clock.delay = (ms, signal) => {
      if (ms === 1000) controller.abort();
      return delay(ms, signal);
    };
    expect(await harness.engine.run(id, { signal: controller.signal })).toBe('CANCELLED');
    expect(harness.calls).toEqual(['Flaky']);
  });

  it('backs off exponentially between retries', async () => {
    const harness = createHarness();
    const id = addExecution(harness, {
      nodes: [
        ['Start', 'trigger'],
        [
          'Flaky',
          'fake',
          { fail: { code: 'E', retryable: true } },
          { retry: { maxAttempts: 4, backoffMs: 100 }, timeoutMs: 1000 },
        ],
      ],
      edges: [['Start', 'Flaky']],
    });
    expect(await harness.engine.run(id)).toBe('FAILED');
    const backoffs = harness.clock.delays.filter((ms) => ms !== 1000 && ms !== 30_000);
    expect(backoffs).toEqual([100, 200, 400]);
    expect(harness.store.node(id, 'Flaky')?.attempt).toBe(4);
  });

  it('retries a failed execution without repeating successful nodes', async () => {
    const harness = createHarness();
    const spec: Pick<Fixture, 'nodes' | 'edges'> = {
      nodes: [
        ['Start', 'trigger'],
        ['A', 'fake'],
        ['B', 'fake', { fail: { code: 'DOWN', times: 1 } }],
        ['C', 'fake'],
      ],
      edges: [
        ['Start', 'A'],
        ['A', 'B'],
        ['B', 'C'],
      ],
    };
    const original = addExecution(harness, spec, 'exec-original');
    expect(await harness.engine.run(original)).toBe('FAILED');
    expect(harness.store.statuses(original)).toMatchObject({ B: 'FAILED', C: 'SKIPPED' });

    const states = createRetryStates(
      original,
      (await harness.store.loadNodeStates(original)).values(),
    );
    expect(states.find((state) => state.nodeId === 'A')?.copiedFrom).toBe('exec-original:A');
    const retry = addExecution(harness, spec, 'exec-retry', states);
    expect(await harness.engine.run(retry)).toBe('SUCCESS');
    expect(harness.calls).toEqual(['A', 'B', 'B', 'C']);
  });

  it('fails when the execution exceeds its running-time budget', async () => {
    const harness = createHarness();
    const id = addExecution(harness, linear);
    harness.store.execution(id).activeMs = 60 * 60_000 + 1;
    expect(await harness.engine.run(id)).toBe('FAILED');
    expect(harness.store.execution(id).error?.code).toBe('EXECUTION_TIMEOUT');
    expect(harness.store.statuses(id)).toEqual({
      Start: 'FAILED',
      A: 'SKIPPED',
      B: 'SKIPPED',
      C: 'SKIPPED',
    });
  });

  it('fails cleanly for an unknown trigger, unknown node type and invalid config', async () => {
    const harness = createHarness();
    const missingTrigger = addExecution(harness, { ...linear, trigger: 'Nope' }, 'x1');
    expect(await harness.engine.run(missingTrigger)).toBe('FAILED');
    expect(harness.store.execution(missingTrigger).error?.code).toBe('INVALID_WORKFLOW');

    const unknown = addExecution(
      harness,
      {
        nodes: [
          ['Start', 'trigger'],
          ['Ghost', 'teleport'],
        ],
        edges: [['Start', 'Ghost']],
      },
      'x2',
    );
    expect(await harness.engine.run(unknown)).toBe('FAILED');
    expect(harness.store.execution(unknown).error?.code).toBe('NODE_TYPE_UNAVAILABLE');

    const invalid = addExecution(
      harness,
      {
        nodes: [
          ['Start', 'trigger'],
          ['Wait', 'delay', {}],
        ],
        edges: [['Start', 'Wait']],
      },
      'x3',
    );
    expect(await harness.engine.run(invalid)).toBe('FAILED');
    expect(harness.store.execution(invalid).error).toMatchObject({ code: 'INVALID_CONFIG' });
  });

  it('treats a non-NodeError throw as a non-retryable NODE_ERROR', async () => {
    const harness = createHarness();
    harness.registry.getExecutor = () => ({
      type: 'fake',
      execute: () => Promise.reject(new TypeError('oops')),
    });
    const id = addExecution(harness, {
      nodes: [['Start', 'trigger']],
      edges: [],
    });
    expect(await harness.engine.run(id)).toBe('FAILED');
    expect(harness.store.execution(id).error).toEqual({ code: 'NODE_ERROR', message: 'oops' });
  });
});

describe('planExecution', () => {
  it('orders ready nodes by canvas position, then ID', () => {
    const graph = buildGraph(
      [
        ['Start', 'trigger'],
        ['Low', 'fake'],
        ['High', 'fake'],
      ],
      [
        ['Start', 'Low'],
        ['Start', 'High'],
      ],
    );
    graph.nodes[1]!.position = { x: 0, y: 500 };
    graph.nodes[2]!.position = { x: 0, y: 100 };
    expect(planExecution(graph, 'Start').order.map((node) => node.id)).toEqual([
      'Start',
      'High',
      'Low',
    ]);
  });

  it('breaks position ties by x, then by node ID', () => {
    const graph = buildGraph(
      [
        ['Start', 'trigger'],
        ['b', 'fake'],
        ['a', 'fake'],
        ['Right', 'fake'],
      ],
      [
        ['Start', 'b'],
        ['Start', 'a'],
        ['Start', 'Right'],
      ],
    );
    for (const node of graph.nodes.slice(1)) node.position = { x: 0, y: 100 };
    graph.nodes[3]!.position = { x: -50, y: 100 };
    expect(planExecution(graph, 'Start').order.map((node) => node.id)).toEqual([
      'Start',
      'Right',
      'a',
      'b',
    ]);
  });

  it('refuses a cycle', () => {
    const graph = buildGraph(
      [
        ['Start', 'trigger'],
        ['A', 'fake'],
        ['B', 'fake'],
      ],
      [
        ['Start', 'A'],
        ['A', 'B'],
        ['B', 'A'],
      ],
    );
    expect(() => planExecution(graph, 'Start')).toThrow('cycle');
  });
});
