import { type LogLevel, NodeError, type NodeExecutor } from '@flowforge/node-sdk';
import { invalidInput, isPlainObject, setPath, toText } from './shared.js';

/** Writes the message to the execution log; the input passes through. */
export const logMessage: NodeExecutor<{ level: LogLevel; message?: unknown }> = {
  type: 'logMessage',
  async execute({ config, input, log }) {
    log[config.level](toText(config.message));
    return { kind: 'success', output: input };
  },
};

/** Builds an object from `{ outputPath, expression }` mappings (expressions already resolved). */
export const transformData: NodeExecutor<{
  mappings: { outputPath: string; expression?: unknown }[];
  keepInput: boolean;
}> = {
  type: 'transformData',
  async execute({ config, input }) {
    const output: Record<string, unknown> =
      config.keepInput && isPlainObject(input) ? structuredClone(input) : {};
    for (const mapping of config.mappings) setPath(output, mapping.outputPath, mapping.expression);
    return { kind: 'success', output };
  },
};

/** Adds variables to `$vars` for later nodes; the input passes through. */
export const setVariables: NodeExecutor<{ variables: { key: string; expression?: unknown }[] }> = {
  type: 'setVariables',
  async execute({ config, input }) {
    const variables: Record<string, unknown> = {};
    for (const variable of config.variables) variables[variable.key] = variable.expression;
    return { kind: 'success', output: input, variables };
  },
};

/** Parses a JSON string, or turns a value into a JSON string. */
export const jsonParser: NodeExecutor<{ source?: unknown; mode: 'parse' | 'stringify' }> = {
  type: 'jsonParser',
  async execute({ config }) {
    if (config.mode === 'stringify')
      return { kind: 'success', output: JSON.stringify(config.source ?? null) };
    if (typeof config.source !== 'string')
      throw invalidInput('Parse needs a JSON string as its source.');
    try {
      return { kind: 'success', output: JSON.parse(config.source) as unknown };
    } catch (error) {
      throw new NodeError(
        'INVALID_JSON',
        `The source is not valid JSON: ${(error as Error).message}`,
      );
    }
  },
};

/**
 * Handles an error routed from another node (`{ error, input }`): logs it at the chosen level
 * and outputs the configured value, or the routed payload when none is set.
 */
export const errorHandler: NodeExecutor<{ level: LogLevel; output?: unknown }> = {
  type: 'errorHandler',
  async execute({ config, input, log }) {
    const routed = isPlainObject(input) ? input : {};
    const error = isPlainObject(routed['error']) ? routed['error'] : {};
    log[config.level](
      `Handled error ${toText(error['code']) || 'UNKNOWN'}: ${toText(error['message']) || 'no message'}`,
    );
    const output = config.output === undefined || config.output === '' ? input : config.output;
    return { kind: 'success', output };
  },
};
