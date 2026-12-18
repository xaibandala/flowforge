import { describe, expect, it } from 'vitest';
import {
  builtInNodeTypes,
  credentialTypes,
  getCredentialType,
  nodeOutputs,
  secretFields,
} from '../src/definitions/index.js';
import { createBuiltInRegistry, nodeTypesMissingExecutors } from '../src/executors/index.js';

describe('node definitions', () => {
  it('registers every MVP type once with a valid default config and handles', () => {
    expect(builtInNodeTypes).toHaveLength(14);
    expect(new Set(builtInNodeTypes.map((node) => node.type)).size).toBe(builtInNodeTypes.length);
    for (const node of builtInNodeTypes) {
      expect(node.configSchema.safeParse(node.defaultConfig).success, node.type).toBe(true);
      expect(new Set(node.inputs.map((handle) => handle.id)).size).toBe(node.inputs.length);
      const outputs = nodeOutputs(node.type, node.defaultConfig);
      expect(outputs.length, node.type).toBeGreaterThan(0);
      expect(new Set(outputs.map((handle) => handle.id)).size).toBe(outputs.length);
      if (node.category === 'trigger') expect(node.inputs).toEqual([]);
    }
  });

  it('creates Switch case handles from the current config', () => {
    expect(
      nodeOutputs('switch', { cases: [{ value: 'a' }, { value: 'b' }] }).map((handle) => handle.id),
    ).toEqual(['case_0', 'case_1', 'default']);
    expect(nodeOutputs('merge', {}).map((handle) => handle.id)).toEqual(['main']);
    expect(
      builtInNodeTypes.find((node) => node.type === 'merge')?.inputs.map((handle) => handle.id),
    ).toEqual(['in_1', 'in_2', 'in_3', 'in_4', 'in_5']);
  });

  it('lists credential types whose slots exist', () => {
    const known = new Set(credentialTypes.map((type) => type.type));
    for (const node of builtInNodeTypes)
      for (const slot of node.credentialSlots ?? [])
        for (const type of slot.types)
          expect(known.has(type), `${node.type}.${slot.name}`).toBe(true);
    expect(secretFields('smtp')).toEqual(['password']);
    expect(
      getCredentialType('smtp')?.schema.parse({ host: 'h', port: '587', fromAddress: 'a@b.co' }),
    ).toEqual({
      host: 'h',
      port: '587',
      secure: 'false',
      username: '',
      password: '',
      fromAddress: 'a@b.co',
    });
    expect(
      getCredentialType('httpHeader')?.schema.safeParse({ headerName: 'Bad Header', value: 'v' })
        .success,
    ).toBe(false);
  });

  it('has an executor for every definition (registry completeness)', () => {
    expect(nodeTypesMissingExecutors()).toEqual([]);
    const registry = createBuiltInRegistry();
    for (const node of builtInNodeTypes) {
      expect(registry.getDefinition(node.type)).toBe(node);
      expect(registry.getExecutor(node.type)?.type).toBe(node.type);
    }
    expect(registry.getExecutor('unknown')).toBeUndefined();
  });
});
