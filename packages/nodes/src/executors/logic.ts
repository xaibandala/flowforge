import { NodeError, type NodeExecutor } from '@flowforge/node-sdk';
import { type IF_OPERATORS, MAX_DELAY_MS } from '../definitions/index.js';
import { invalidInput, isPlainObject, toText } from './shared.js';

type Operator = (typeof IF_OPERATORS)[number];

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (isPlainObject(value) && Object.keys(value).length === 0)
  );
}

function looseEqual(left: unknown, right: unknown): boolean {
  if (typeof left === 'number' || typeof right === 'number')
    return Number(left) === Number(right) && toText(left) !== '' && toText(right) !== '';
  return toText(left) === toText(right);
}

function toNumber(value: unknown, side: string): number {
  const number = typeof value === 'number' ? value : Number(toText(value));
  if (toText(value) === '' || Number.isNaN(number))
    throw invalidInput(`The ${side} value "${toText(value)}" is not a number.`);
  return number;
}

export function evaluateCondition(left: unknown, operator: Operator, right: unknown): boolean {
  switch (operator) {
    case 'equals':
      return looseEqual(left, right);
    case 'notEquals':
      return !looseEqual(left, right);
    case 'contains':
      return Array.isArray(left)
        ? left.some((item) => looseEqual(item, right))
        : toText(left).includes(toText(right));
    case 'notContains':
      return !evaluateCondition(left, 'contains', right);
    case 'startsWith':
      return toText(left).startsWith(toText(right));
    case 'endsWith':
      return toText(left).endsWith(toText(right));
    case 'greaterThan':
      return toNumber(left, 'left') > toNumber(right, 'right');
    case 'greaterOrEqual':
      return toNumber(left, 'left') >= toNumber(right, 'right');
    case 'lessThan':
      return toNumber(left, 'left') < toNumber(right, 'right');
    case 'lessOrEqual':
      return toNumber(left, 'left') <= toNumber(right, 'right');
    case 'isEmpty':
      return isEmpty(left);
    case 'isNotEmpty':
      return !isEmpty(left);
  }
}

/** Activates `true` or `false`; the input passes through. No conditions counts as true. */
export const ifElse: NodeExecutor<{
  mode: 'all' | 'any';
  conditions: { left?: unknown; operator: Operator; right?: unknown }[];
}> = {
  type: 'ifElse',
  async execute({ config, input }) {
    const results = config.conditions.map((condition) =>
      evaluateCondition(condition.left, condition.operator, condition.right),
    );
    const passed =
      !results.length || (config.mode === 'all' ? results.every(Boolean) : results.some(Boolean));
    return { kind: 'success', output: input, branches: [passed ? 'true' : 'false'] };
  },
};

/** Activates the first case whose value equals the switch value, else `default`. */
export const switchNode: NodeExecutor<{ value?: unknown; cases: { value?: unknown }[] }> = {
  type: 'switch',
  async execute({ config, input }) {
    const index = config.cases.findIndex((item) => looseEqual(config.value, item.value));
    return {
      kind: 'success',
      output: input,
      branches: [index === -1 ? 'default' : `case_${index}`],
    };
  },
};

/** Combines active inputs (engine doc §5.3). */
export const merge: NodeExecutor<{ mode: 'append' | 'object' | 'requireAll' }> = {
  type: 'merge',
  async execute({ config, input, connectedInputs }) {
    const inputs = isPlainObject(input) ? input : {};
    const handles = Object.keys(inputs).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
    if (config.mode === 'append')
      return { kind: 'success', output: handles.map((handle) => inputs[handle]) };
    if (config.mode === 'requireAll') {
      const missing = connectedInputs.filter((handle) => !(handle in inputs));
      if (missing.length)
        throw new NodeError(
          'MERGE_INPUT_MISSING',
          `These inputs were not active: ${missing.join(', ')}.`,
        );
    }
    return { kind: 'success', output: Object.fromEntries(handles.map((h) => [h, inputs[h]])) };
  },
};

/**
 * Waits, then passes the input through (engine doc §5.7). The first run returns `wait`; the
 * resumed run returns success. An `until` date in the past continues at once.
 */
export const delay: NodeExecutor<{
  mode: 'duration' | 'until';
  durationMs: number;
  until: string;
}> = {
  type: 'delay',
  async execute({ config, input, resumeState }) {
    if (resumeState !== undefined) return { kind: 'success', output: input };
    const now = Date.now();
    let resumeAt: number;
    if (config.mode === 'duration') resumeAt = now + config.durationMs;
    else {
      resumeAt = new Date(config.until).getTime();
      if (Number.isNaN(resumeAt)) throw invalidInput(`"${config.until}" is not a valid date.`);
      if (resumeAt - now > MAX_DELAY_MS) throw invalidInput('A delay can be at most 30 days.');
      if (resumeAt <= now) return { kind: 'success', output: input };
    }
    return { kind: 'wait', resumeAt: new Date(resumeAt), state: { resumeAt } };
  },
};
