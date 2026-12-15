import { describe, expect, it } from 'vitest';
import { emptyWorkflowGraph } from '@flowforge/shared-types';
import { createEditorStore } from './editor-store';
import { autoLayout } from './auto-layout';

describe('auto layout', () => {
  it('places connected nodes from left to right', () => {
    const store = createEditorStore();
    store.getState().load(emptyWorkflowGraph, 'Demo', 1);
    const second = store.getState().addNode('logMessage', { x: 0, y: 0 })!;
    const third = store.getState().addNode('jsonParser', { x: 0, y: 0 })!;
    store.getState().connect('manual-trigger', 'main', second, 'main');
    store.getState().connect(second, 'main', third, 'main');
    const positions = autoLayout(store.getState().graph);
    expect(positions['manual-trigger']!.x).toBeLessThan(positions[second]!.x);
    expect(positions[second]!.x).toBeLessThan(positions[third]!.x);
  });
});
