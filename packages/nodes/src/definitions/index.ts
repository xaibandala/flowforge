import { z } from 'zod';
import type { NodeDefinition, HandleSpec } from '@flowforge/node-sdk';

const main: HandleSpec = { id: 'main', label: 'Main' };
const textMap = z.record(z.string(), z.string());
const level = z.enum(['debug', 'info', 'warn', 'error']);
const method = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/**
 * A field whose value may be an expression. Configs are validated twice: as typed in the
 * editor (strings) and after expressions are resolved (any JSON value), so both must pass.
 */
const expressionValue = z.unknown();

export const IF_OPERATORS = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'greaterThan',
  'greaterOrEqual',
  'lessThan',
  'lessOrEqual',
  'isEmpty',
  'isNotEmpty',
] as const;
export const MAX_DELAY_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_EMAIL_RECIPIENTS = 50;
export * from './credentials.js';

export const builtInNodeTypes: readonly NodeDefinition[] = [
  {
    type: 'manualTrigger',
    typeVersion: 1,
    category: 'trigger',
    displayName: 'Manual Trigger',
    description: 'Start a workflow by hand.',
    icon: 'play',
    inputs: [],
    outputs: [main],
    configSchema: z.object({ testInput: z.unknown().optional() }),
    defaultConfig: {},
    fields: [{ key: 'testInput', label: 'Test input', kind: 'json' }],
  },
  {
    type: 'webhookTrigger',
    typeVersion: 1,
    category: 'trigger',
    displayName: 'Webhook Trigger',
    description: 'Start when a webhook request arrives.',
    icon: 'webhook',
    inputs: [],
    outputs: [main],
    configSchema: z.object({
      method: method.default('POST'),
      requireSignature: z.boolean().default(false),
    }),
    defaultConfig: { method: 'POST', requireSignature: false },
    fields: [
      {
        key: 'method',
        label: 'Method',
        kind: 'select',
        options: method.options.map((value) => ({ value, label: value })),
      },
      { key: 'requireSignature', label: 'Require signature', kind: 'checkbox' },
    ],
  },
  {
    type: 'scheduleTrigger',
    typeVersion: 1,
    category: 'trigger',
    displayName: 'Schedule Trigger',
    description: 'Start on a cron schedule.',
    icon: 'calendar-clock',
    inputs: [],
    outputs: [main],
    configSchema: z.object({ cron: z.string(), timezone: z.string() }),
    defaultConfig: { cron: '0 * * * *', timezone: 'UTC' },
    fields: [
      { key: 'cron', label: 'Cron expression', kind: 'cron' },
      { key: 'timezone', label: 'Timezone', kind: 'text' },
    ],
  },
  {
    type: 'httpRequest',
    typeVersion: 1,
    category: 'action',
    displayName: 'HTTP Request',
    description: 'Call a public HTTP endpoint.',
    icon: 'globe',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({
      method,
      url: z.string(),
      headers: textMap,
      query: textMap,
      body: expressionValue,
      responseType: z.enum(['json', 'text']),
    }),
    defaultConfig: {
      method: 'GET',
      url: '',
      headers: {},
      query: {},
      body: '',
      responseType: 'json',
    },
    credentialSlots: [
      {
        name: 'auth',
        label: 'Authentication',
        types: ['httpBasic', 'httpBearer', 'httpHeader'],
        required: false,
      },
    ],
    fields: [
      {
        key: 'method',
        label: 'Method',
        kind: 'select',
        options: method.options.map((value) => ({ value, label: value })),
      },
      { key: 'url', label: 'URL', kind: 'text' },
      { key: 'headers', label: 'Headers', kind: 'json' },
      { key: 'query', label: 'Query parameters', kind: 'json' },
      { key: 'body', label: 'Body', kind: 'textarea' },
      {
        key: 'responseType',
        label: 'Response type',
        kind: 'select',
        options: [
          { value: 'json', label: 'JSON' },
          { value: 'text', label: 'Text' },
        ],
      },
    ],
  },
  {
    type: 'sendEmail',
    typeVersion: 1,
    category: 'action',
    displayName: 'Send Email',
    description: 'Send an email through an SMTP credential.',
    icon: 'mail',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({
      to: expressionValue,
      cc: expressionValue.optional(),
      bcc: expressionValue.optional(),
      replyTo: expressionValue.optional(),
      subject: expressionValue,
      text: expressionValue.optional(),
      html: expressionValue.optional(),
    }),
    defaultConfig: { to: '', cc: '', bcc: '', replyTo: '', subject: '', text: '', html: '' },
    credentialSlots: [{ name: 'smtp', label: 'SMTP server', types: ['smtp'], required: true }],
    fields: [
      {
        key: 'to',
        label: 'To',
        kind: 'text',
        description: 'Comma-separated addresses, or an expression giving a list.',
      },
      { key: 'cc', label: 'Cc', kind: 'text' },
      { key: 'bcc', label: 'Bcc', kind: 'text' },
      { key: 'replyTo', label: 'Reply-To', kind: 'text' },
      { key: 'subject', label: 'Subject', kind: 'text' },
      { key: 'text', label: 'Text body', kind: 'textarea' },
      {
        key: 'html',
        label: 'HTML body',
        kind: 'textarea',
        description: 'Optional. Sent as the HTML part; mail clients sanitize it.',
      },
    ],
  },
  {
    type: 'logMessage',
    typeVersion: 1,
    category: 'action',
    displayName: 'Log Message',
    description: 'Write a message to the execution log.',
    icon: 'list',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({ level, message: expressionValue }),
    defaultConfig: { level: 'info', message: '' },
    fields: [
      {
        key: 'level',
        label: 'Level',
        kind: 'select',
        options: level.options.map((value) => ({ value, label: value })),
      },
      { key: 'message', label: 'Message', kind: 'textarea' },
    ],
  },
  {
    type: 'transformData',
    typeVersion: 1,
    category: 'action',
    displayName: 'Transform Data',
    description: 'Map expressions to output paths.',
    icon: 'shuffle',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({
      mappings: z.array(z.object({ outputPath: z.string().min(1), expression: expressionValue })),
      keepInput: z.boolean(),
    }),
    defaultConfig: { mappings: [], keepInput: true },
    fields: [
      {
        key: 'mappings',
        label: 'Mappings',
        kind: 'json',
        description: 'JSON array of outputPath and expression pairs.',
      },
      { key: 'keepInput', label: 'Keep input fields', kind: 'checkbox' },
    ],
  },
  {
    type: 'ifElse',
    typeVersion: 1,
    category: 'logic',
    displayName: 'IF / ELSE',
    description: 'Choose a true or false path.',
    icon: 'split',
    inputs: [main],
    outputs: [
      { id: 'true', label: 'True' },
      { id: 'false', label: 'False' },
    ],
    configSchema: z.object({
      mode: z.enum(['all', 'any']),
      conditions: z.array(
        z.object({
          left: expressionValue,
          operator: z.enum(IF_OPERATORS),
          right: expressionValue.optional(),
        }),
      ),
    }),
    defaultConfig: { mode: 'all', conditions: [] },
    fields: [
      {
        key: 'mode',
        label: 'Match',
        kind: 'select',
        options: [
          { value: 'all', label: 'All conditions' },
          { value: 'any', label: 'Any condition' },
        ],
      },
      { key: 'conditions', label: 'Conditions', kind: 'json' },
    ],
  },
  {
    type: 'switch',
    typeVersion: 1,
    category: 'logic',
    displayName: 'Switch',
    description: 'Route to a matching case or the default path.',
    icon: 'git-branch',
    inputs: [main],
    outputs: (config) => [
      ...(Array.isArray(config['cases']) ? config['cases'].slice(0, 10) : []).map((_, index) => ({
        id: `case_${index}`,
        label: `Case ${index + 1}`,
      })),
      { id: 'default', label: 'Default' },
    ],
    configSchema: z.object({
      value: expressionValue,
      cases: z.array(z.object({ value: expressionValue, label: z.string() })).max(10),
    }),
    defaultConfig: { value: '', cases: [] },
    fields: [
      { key: 'value', label: 'Value expression', kind: 'text' },
      { key: 'cases', label: 'Cases', kind: 'json' },
    ],
  },
  {
    type: 'merge',
    typeVersion: 1,
    category: 'logic',
    displayName: 'Merge',
    description: 'Combine active input branches.',
    icon: 'merge',
    inputs: Array.from({ length: 5 }, (_, index) => ({
      id: `in_${index + 1}`,
      label: `Input ${index + 1}`,
    })),
    outputs: [main],
    configSchema: z.object({ mode: z.enum(['append', 'object', 'requireAll']) }),
    defaultConfig: { mode: 'append' },
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        kind: 'select',
        options: [
          { value: 'append', label: 'Append' },
          { value: 'object', label: 'Object' },
          { value: 'requireAll', label: 'Require all' },
        ],
      },
    ],
  },
  {
    type: 'delay',
    typeVersion: 1,
    category: 'logic',
    displayName: 'Delay',
    description: 'Pause before continuing.',
    icon: 'timer',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({
      mode: z.enum(['duration', 'until']),
      durationMs: z.number().int().min(1000).max(MAX_DELAY_MS),
      until: z.string(),
    }),
    defaultConfig: { mode: 'duration', durationMs: 1000, until: '' },
    fields: [
      {
        key: 'mode',
        label: 'Mode',
        kind: 'select',
        options: [
          { value: 'duration', label: 'Duration' },
          { value: 'until', label: 'Until date' },
        ],
      },
      { key: 'durationMs', label: 'Duration in milliseconds', kind: 'number' },
      { key: 'until', label: 'Until', kind: 'text' },
    ],
  },
  {
    type: 'setVariables',
    typeVersion: 1,
    category: 'utility',
    displayName: 'Set Variables',
    description: 'Assign variables for later nodes.',
    icon: 'braces',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({
      variables: z.array(
        z.object({
          key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, digits and _'),
          expression: expressionValue,
        }),
      ),
    }),
    defaultConfig: { variables: [] },
    fields: [{ key: 'variables', label: 'Variables', kind: 'json' }],
  },
  {
    type: 'jsonParser',
    typeVersion: 1,
    category: 'utility',
    displayName: 'JSON Parser',
    description: 'Parse or stringify JSON.',
    icon: 'file-json',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({ source: expressionValue, mode: z.enum(['parse', 'stringify']) }),
    defaultConfig: { source: '', mode: 'parse' },
    fields: [
      { key: 'source', label: 'Source expression', kind: 'text' },
      {
        key: 'mode',
        label: 'Mode',
        kind: 'select',
        options: [
          { value: 'parse', label: 'Parse' },
          { value: 'stringify', label: 'Stringify' },
        ],
      },
    ],
  },
  {
    type: 'errorHandler',
    typeVersion: 1,
    category: 'utility',
    displayName: 'Error Handler',
    description: 'Process errors routed from another node.',
    icon: 'shield-alert',
    inputs: [main],
    outputs: [main],
    configSchema: z.object({ level, output: expressionValue }),
    defaultConfig: { level: 'error', output: '' },
    fields: [
      {
        key: 'level',
        label: 'Log level',
        kind: 'select',
        options: level.options.map((value) => ({ value, label: value })),
      },
      { key: 'output', label: 'Output expression', kind: 'textarea' },
    ],
  },
];

const registry = new Map(builtInNodeTypes.map((definition) => [definition.type, definition]));

export function getNodeDefinition(type: string): NodeDefinition | undefined {
  return registry.get(type);
}

export function nodeOutputs(type: string, config: Record<string, unknown>): readonly HandleSpec[] {
  const outputs = registry.get(type)?.outputs;
  return typeof outputs === 'function' ? outputs(config) : (outputs ?? []);
}
