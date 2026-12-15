import { describe, expect, it } from 'vitest';
import { emptyWorkflowGraph } from '@flowforge/shared-types';
import { createEditorStore } from './editor-store';

describe('editor history and graph rules', () => {
  it('supports more than 50 undo steps and clears dirty state after save', () => {
    const store = createEditorStore();
    store.getState().load(emptyWorkflowGraph, 'Demo', 1);
    const id = store.getState().addNode('logMessage', { x: 100, y: 0 })!;
    for (let step = 1; step <= 55; step++) store.getState().moveNode(id, { x: 100 + step, y: 0 });
    expect(store.getState().past.length).toBeGreaterThanOrEqual(55);
    for (let step = 0; step < 55; step++) store.getState().undo();
    expect(store.getState().graph.nodes.find((node) => node.id === id)?.position.x).toBe(100);
    for (let step = 0; step < 55; step++) store.getState().redo();
    expect(store.getState().graph.nodes.find((node) => node.id === id)?.position.x).toBe(155);
    const { graph, name } = store.getState();
    store.getState().markSaved(graph, name, 2);
    expect(store.getState()).toMatchObject({ dirty: false, draftRevision: 2 });
  });

  it('rejects duplicate edges and connections into a trigger', () => {
    const store = createEditorStore();
    store.getState().load(emptyWorkflowGraph, 'Demo', 1);
    const task = store.getState().addNode('logMessage', { x: 200, y: 0 })!;
    expect(store.getState().connect('manual-trigger', 'main', task, 'main')).toBe(true);
    expect(store.getState().connect('manual-trigger', 'main', task, 'main')).toBe(false);
    expect(store.getState().connect(task, 'main', 'manual-trigger', 'main')).toBe(false);
    expect(store.getState().graph.edges).toHaveLength(1);
    store.getState().deleteNode(task);
    expect(store.getState().graph.edges).toHaveLength(0);
    store.getState().undo();
    expect(store.getState().graph.edges).toHaveLength(1);
  });

  it('renames referenced nodes without changing unrelated expressions', () => {
    const store = createEditorStore();
    store.getState().load(emptyWorkflowGraph, 'Demo', 1);
    const task = store.getState().addNode('logMessage', { x: 200, y: 0 })!;
    store.getState().updateConfig(task, {
      level: 'info',
      message: '{{$node["Manual Trigger"].value}} and $node["Other"]',
    });
    expect(store.getState().renameNode('manual-trigger', 'Start')).toBe(true);
    expect(store.getState().graph.nodes.find((node) => node.id === task)?.config['message']).toBe(
      '{{$node["Start"].value}} and $node["Other"]',
    );
    expect(store.getState().renameNode(task, 'start')).toBe(false);
  });

  it('keeps edits made while a save is pending dirty', () => {
    const store = createEditorStore();
    store.getState().load(emptyWorkflowGraph, 'Demo', 1);
    store.getState().setName('First save');
    const snapshot = store.getState();
    store.getState().setName('Newer edit');
    store.getState().markSaved(snapshot.graph, snapshot.name, 2);
    expect(store.getState()).toMatchObject({ name: 'Newer edit', dirty: true, draftRevision: 2 });
  });
});
