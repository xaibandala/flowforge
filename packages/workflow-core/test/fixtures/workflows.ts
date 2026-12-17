import type { Fixture } from './harness.js';

/** Data-only engine fixtures (docs/engine/execution-engine.md §8). */
export const fixtures: Fixture[] = [
  {
    name: 'linear chain passes output to input',
    nodes: [
      ['Start', 'trigger'],
      ['A', 'fake', { output: { n: '{{ $input.value + 1 }}' } }],
      ['B', 'fake', { output: '{{ $input.n * 10 }}' }],
    ],
    edges: [
      ['Start', 'A'],
      ['A', 'B'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', A: 'SUCCESS', B: 'SUCCESS' },
      outputs: { A: { n: 2 }, B: 20 },
      calls: ['A', 'B'],
    },
  },
  {
    name: 'IF true branch runs, false branch is skipped',
    nodes: [
      ['Start', 'trigger'],
      ['Check', 'fake', { branches: ['true'] }],
      ['Yes', 'fake'],
      ['No', 'fake'],
      ['AfterNo', 'fake'],
    ],
    edges: [
      ['Start', 'Check'],
      ['Check', 'Yes', 'true'],
      ['Check', 'No', 'false'],
      ['No', 'AfterNo'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: {
        Start: 'SUCCESS',
        Check: 'SUCCESS',
        Yes: 'SUCCESS',
        No: 'SKIPPED',
        AfterNo: 'SKIPPED',
      },
      calls: ['Check', 'Yes'],
    },
  },
  {
    name: 'IF false branch runs, true branch is skipped',
    nodes: [
      ['Start', 'trigger'],
      ['Check', 'fake', { branches: ['false'] }],
      ['Yes', 'fake'],
      ['No', 'fake'],
    ],
    edges: [
      ['Start', 'Check'],
      ['Check', 'Yes', 'true'],
      ['Check', 'No', 'false'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Check: 'SUCCESS', Yes: 'SKIPPED', No: 'SUCCESS' },
    },
  },
  {
    name: 'Switch falls through to default',
    nodes: [
      ['Start', 'trigger'],
      ['Route', 'fake', { branches: ['default'] }],
      ['Case0', 'fake'],
      ['Case1', 'fake'],
      ['Fallback', 'fake'],
    ],
    edges: [
      ['Start', 'Route'],
      ['Route', 'Case0', 'case_0'],
      ['Route', 'Case1', 'case_1'],
      ['Route', 'Fallback', 'default'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: {
        Start: 'SUCCESS',
        Route: 'SUCCESS',
        Case0: 'SKIPPED',
        Case1: 'SKIPPED',
        Fallback: 'SUCCESS',
      },
    },
  },
  {
    name: 'nested branches join with a single active input',
    nodes: [
      ['Start', 'trigger'],
      ['Outer', 'fake', { branches: ['true'] }],
      ['Inner', 'fake', { branches: ['false'], output: 'inner' }],
      ['Other', 'fake', { output: 'other' }],
      ['Join', 'fake'],
    ],
    edges: [
      ['Start', 'Outer'],
      ['Outer', 'Inner', 'true'],
      ['Outer', 'Other', 'false'],
      ['Inner', 'Join', 'false'],
      ['Other', 'Join'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: {
        Start: 'SUCCESS',
        Outer: 'SUCCESS',
        Inner: 'SUCCESS',
        Other: 'SKIPPED',
        Join: 'SUCCESS',
      },
      outputs: { Join: 'inner' },
    },
  },
  {
    name: 'two active inputs into a non-Merge node fail the execution',
    nodes: [
      ['Start', 'trigger'],
      ['A', 'fake'],
      ['B', 'fake'],
      ['Join', 'fake'],
      ['After', 'fake'],
    ],
    edges: [
      ['Start', 'A'],
      ['Start', 'B'],
      ['A', 'Join'],
      ['B', 'Join'],
      ['Join', 'After'],
    ],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', A: 'SUCCESS', B: 'SUCCESS', Join: 'FAILED', After: 'SKIPPED' },
      error: 'MULTIPLE_ACTIVE_INPUTS',
    },
  },
  ...(['append', 'object', 'requireAll'] as const).map((mode): Fixture => ({
    name: `Merge in ${mode} mode with both inputs active`,
    nodes: [
      ['Start', 'trigger'],
      ['A', 'fake', { output: 'a' }],
      ['B', 'fake', { output: 'b' }],
      ['Merge', 'merge', { mode }],
    ],
    edges: [
      ['Start', 'A'],
      ['Start', 'B'],
      ['A', 'Merge', 'main', 'in_1'],
      ['B', 'Merge', 'main', 'in_2'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', A: 'SUCCESS', B: 'SUCCESS', Merge: 'SUCCESS' },
      outputs: { Merge: mode === 'append' ? ['a', 'b'] : { in_1: 'a', in_2: 'b' } },
    },
  })),
  {
    name: 'Merge runs with one active input and gets only that input',
    nodes: [
      ['Start', 'trigger'],
      ['Check', 'fake', { branches: ['true'] }],
      ['A', 'fake', { output: 'a' }],
      ['B', 'fake', { output: 'b' }],
      ['Merge', 'merge', { mode: 'object' }],
    ],
    edges: [
      ['Start', 'Check'],
      ['Check', 'A', 'true'],
      ['Check', 'B', 'false'],
      ['A', 'Merge', 'main', 'in_1'],
      ['B', 'Merge', 'main', 'in_2'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Check: 'SUCCESS', A: 'SUCCESS', B: 'SKIPPED', Merge: 'SUCCESS' },
      outputs: { Merge: { in_1: 'a' } },
    },
  },
  {
    name: 'Merge requireAll fails when a connected input is inactive',
    nodes: [
      ['Start', 'trigger'],
      ['Check', 'fake', { branches: ['true'] }],
      ['A', 'fake', { output: 'a' }],
      ['B', 'fake', { output: 'b' }],
      ['Merge', 'merge', { mode: 'requireAll' }],
    ],
    edges: [
      ['Start', 'Check'],
      ['Check', 'A', 'true'],
      ['Check', 'B', 'false'],
      ['A', 'Merge', 'main', 'in_1'],
      ['B', 'Merge', 'main', 'in_2'],
    ],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', Check: 'SUCCESS', A: 'SUCCESS', B: 'SKIPPED', Merge: 'FAILED' },
      error: 'MERGE_INPUT_MISSING',
    },
  },
  {
    name: 'skipping spreads down a branch that was not taken',
    nodes: [
      ['Start', 'trigger'],
      ['Check', 'fake', { branches: ['true'] }],
      ['F1', 'fake'],
      ['F2', 'fake'],
      ['F3', 'fake'],
    ],
    edges: [
      ['Start', 'Check'],
      ['Check', 'F1', 'false'],
      ['F1', 'F2'],
      ['F2', 'F3'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Check: 'SUCCESS', F1: 'SKIPPED', F2: 'SKIPPED', F3: 'SKIPPED' },
      calls: ['Check'],
    },
  },
  {
    name: 'onError fail ends the execution and skips the rest',
    nodes: [
      ['Start', 'trigger'],
      ['Boom', 'fake', { fail: { code: 'BAD' } }],
      ['After', 'fake'],
    ],
    edges: [
      ['Start', 'Boom'],
      ['Boom', 'After'],
    ],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', Boom: 'FAILED', After: 'SKIPPED' },
      error: 'BAD',
    },
  },
  {
    name: 'onError continue passes the error on the main output',
    nodes: [
      ['Start', 'trigger'],
      ['Boom', 'fake', { fail: { code: 'BAD' } }, { onError: 'continue' }],
      ['After', 'fake'],
    ],
    edges: [
      ['Start', 'Boom'],
      ['Boom', 'After'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Boom: 'FAILED', After: 'SUCCESS' },
      outputs: { After: { error: { code: 'BAD', message: 'Boom failed' } } },
    },
  },
  {
    name: 'onError route activates only the error output',
    nodes: [
      ['Start', 'trigger'],
      ['Boom', 'fake', { fail: { code: 'BAD' } }, { onError: 'route' }],
      ['Normal', 'fake'],
      ['Handler', 'fake'],
    ],
    edges: [
      ['Start', 'Boom'],
      ['Boom', 'Normal'],
      ['Boom', 'Handler', 'error'],
    ],
    triggerData: 'payload',
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Boom: 'FAILED', Normal: 'SKIPPED', Handler: 'SUCCESS' },
      outputs: {
        Handler: { error: { code: 'BAD', message: 'Boom failed' }, input: 'payload' },
      },
    },
  },
  {
    name: 'a retryable failure is retried, then succeeds',
    nodes: [
      ['Start', 'trigger'],
      [
        'Flaky',
        'fake',
        { fail: { code: 'HTTP_503', retryable: true, times: 2 }, output: 'ok' },
        { retry: { maxAttempts: 3, backoffMs: 100 } },
      ],
    ],
    edges: [['Start', 'Flaky']],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Flaky: 'SUCCESS' },
      outputs: { Flaky: 'ok' },
      calls: ['Flaky', 'Flaky', 'Flaky'],
    },
  },
  {
    name: 'a non-retryable failure is not retried',
    nodes: [
      ['Start', 'trigger'],
      ['Bad', 'fake', { fail: { code: 'HTTP_400' } }, { retry: { maxAttempts: 3, backoffMs: 0 } }],
    ],
    edges: [['Start', 'Bad']],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', Bad: 'FAILED' },
      calls: ['Bad'],
      error: 'HTTP_400',
    },
  },
  {
    name: 'a node that hangs times out (retryable, then fails)',
    nodes: [
      ['Start', 'trigger'],
      ['Slow', 'fake', { hang: true }, { timeoutMs: 50, retry: { maxAttempts: 2, backoffMs: 0 } }],
    ],
    edges: [['Start', 'Slow']],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', Slow: 'FAILED' },
      calls: ['Slow', 'Slow'],
      error: 'NODE_TIMEOUT',
    },
  },
  {
    name: 'expressions read upstream nodes, variables and workflow data',
    nodes: [
      ['Start', 'trigger'],
      ['Vars', 'fake', { variables: { greeting: 'Hi' }, output: { id: 7 } }],
      [
        'Use',
        'fake',
        {
          output:
            '{{ $vars.greeting }} {{ $node["Vars"].output.id }} {{ $trigger.value }} {{ $workflow.name }} {{ $execution.mode }}',
        },
      ],
    ],
    edges: [
      ['Start', 'Vars'],
      ['Vars', 'Use'],
    ],
    expected: {
      status: 'SUCCESS',
      nodes: { Start: 'SUCCESS', Vars: 'SUCCESS', Use: 'SUCCESS' },
      outputs: { Use: 'Hi 7 1 Fixture MANUAL' },
    },
  },
  {
    name: 'an expression error fails the node with EXPRESSION_ERROR',
    nodes: [
      ['Start', 'trigger'],
      ['Bad', 'fake', { output: '{{ jsonParse("{nope") }}' }],
    ],
    edges: [['Start', 'Bad']],
    expected: {
      status: 'FAILED',
      nodes: { Start: 'SUCCESS', Bad: 'FAILED' },
      calls: [],
      error: 'EXPRESSION_ERROR',
    },
  },
  {
    name: 'only the subgraph of the starting trigger runs',
    nodes: [
      ['Start', 'trigger'],
      ['Other', 'trigger'],
      ['A', 'fake'],
      ['B', 'fake'],
    ],
    edges: [
      ['Start', 'A'],
      ['Other', 'B'],
    ],
    expected: { status: 'SUCCESS', nodes: { Start: 'SUCCESS', A: 'SUCCESS' }, calls: ['A'] },
  },
];
