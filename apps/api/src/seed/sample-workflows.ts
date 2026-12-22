import type { WorkflowGraph } from '@flowforge/shared-types';

type Node = WorkflowGraph['nodes'][number];

export const node = (
  id: string,
  type: string,
  name: string,
  x: number,
  y: number,
  config: Record<string, unknown>,
): Node => ({
  id,
  type,
  typeVersion: 1,
  name,
  position: { x, y },
  config,
  credentials: {},
  settings: {},
});

export const edge = (source: string, target: string, sourceHandle = 'main') => ({
  id: `${source}-${sourceHandle}-${target}`,
  source,
  target,
  sourceHandle,
  targetHandle: 'main',
});

export const get = (url: string) => ({
  method: 'GET',
  url,
  headers: {},
  query: {},
  body: '',
  responseType: 'json',
});

/** Sample workflows for the demo account. They call only hosts on the default demo allowlist. */
export const SAMPLE_WORKFLOWS: { name: string; description: string; graph: WorkflowGraph }[] = [
  {
    name: 'Check a GitHub repository',
    description: 'Fetches a repository and logs whether it is popular.',
    graph: {
      schemaVersion: 1,
      nodes: [
        node('start', 'manualTrigger', 'Start', 0, 0, {}),
        node(
          'fetch',
          'httpRequest',
          'Get repository',
          0,
          140,
          get('https://api.github.com/repos/nodejs/node'),
        ),
        node('popular', 'ifElse', 'Popular?', 0, 280, {
          mode: 'all',
          conditions: [
            { left: '{{ $input.body.stargazers_count }}', operator: 'greaterThan', right: '1000' },
          ],
        }),
        node('yes', 'logMessage', 'Log popular', -160, 420, {
          level: 'info',
          message: '{{ $node["Get repository"].output.body.full_name }} is popular',
        }),
        node('no', 'logMessage', 'Log quiet', 160, 420, {
          level: 'info',
          message: 'Not many stars yet',
        }),
      ],
      edges: [
        edge('start', 'fetch'),
        edge('fetch', 'popular'),
        edge('popular', 'yes', 'true'),
        edge('popular', 'no', 'false'),
      ],
    } as WorkflowGraph,
  },
  {
    name: 'Receive an order',
    description: 'A webhook that reshapes the order and logs it.',
    graph: {
      schemaVersion: 1,
      nodes: [
        node('hook', 'webhookTrigger', 'Order webhook', 0, 0, {
          method: 'POST',
          requireSignature: false,
        }),
        node('shape', 'transformData', 'Shape order', 0, 140, {
          keepInput: false,
          mappings: [
            { outputPath: 'orderId', expression: '{{ $trigger.body.id }}' },
            { outputPath: 'total', expression: '{{ $trigger.body.total }}' },
          ],
        }),
        node('log', 'logMessage', 'Log order', 0, 280, {
          level: 'info',
          message: 'Order {{ $input.orderId }} for {{ $input.total }}',
        }),
      ],
      edges: [edge('hook', 'shape'), edge('shape', 'log')],
    } as WorkflowGraph,
  },
  {
    name: 'Hourly status check',
    description: 'Every hour, checks a test API and logs the result.',
    graph: {
      schemaVersion: 1,
      nodes: [
        node('every-hour', 'scheduleTrigger', 'Every hour', 0, 0, {
          cron: '0 * * * *',
          timezone: 'UTC',
        }),
        node(
          'ping',
          'httpRequest',
          'Ping',
          0,
          140,
          get('https://jsonplaceholder.typicode.com/todos/1'),
        ),
        node('log', 'logMessage', 'Log status', 0, 280, {
          level: 'info',
          message: 'Status {{ $input.status }}',
        }),
      ],
      edges: [edge('every-hour', 'ping'), edge('ping', 'log')],
    } as WorkflowGraph,
  },
];
