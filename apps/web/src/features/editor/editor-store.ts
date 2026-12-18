import { create } from 'zustand';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { getNodeDefinition, nodeOutputs } from '@flowforge/nodes';

interface Snapshot {
  graph: WorkflowGraph;
  name: string;
}
export interface EditorState {
  graph: WorkflowGraph;
  name: string;
  draftRevision: number;
  selectedNodeId: string | null;
  dirty: boolean;
  past: Snapshot[];
  future: Snapshot[];
  load: (graph: WorkflowGraph, name: string, revision: number) => void;
  markSaved: (graph: WorkflowGraph, name: string, revision: number) => void;
  selectNode: (id: string | null) => void;
  /** Asks the canvas to select and center a node; `tick` changes on every request. */
  focusRequest: { nodeId: string; tick: number } | null;
  focusNode: (id: string) => void;
  setName: (name: string) => void;
  addNode: (type: string, position: { x: number; y: number }) => string | null;
  renameNode: (id: string, name: string) => boolean;
  moveNode: (id: string, position: { x: number; y: number }) => void;
  setPositions: (positions: Record<string, { x: number; y: number }>) => void;
  updateConfig: (id: string, config: Record<string, unknown>) => void;
  setCredential: (id: string, slot: string, credentialId: string | null) => void;
  connect: (source: string, sourceHandle: string, target: string, targetHandle: string) => boolean;
  deleteNode: (id: string) => void;
  deleteEdge: (id: string) => void;
  undo: () => void;
  redo: () => void;
}

const initialGraph: WorkflowGraph = { schemaVersion: 1, nodes: [], edges: [] };
const HISTORY_LIMIT = 100;

function replaceReferences(value: unknown, oldName: string, newName: string): unknown {
  if (typeof value === 'string') {
    const doubleOld = `$node[${JSON.stringify(oldName)}]`;
    const doubleNew = `$node[${JSON.stringify(newName)}]`;
    const singleOld = `$node['${oldName.replaceAll("'", "\\'")}']`;
    const singleNew = `$node['${newName.replaceAll("'", "\\'")}']`;
    return value.replaceAll(doubleOld, doubleNew).replaceAll(singleOld, singleNew);
  }
  if (Array.isArray(value)) return value.map((item) => replaceReferences(item, oldName, newName));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceReferences(item, oldName, newName)]),
    );
  return value;
}

/**
 * Whether an edge may be added. Shared by the store and the canvas, so invalid
 * connections (into a trigger, duplicates, unknown handles) are refused while dragging.
 */
export function canConnect(
  graph: WorkflowGraph,
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
): boolean {
  const sourceNode = graph.nodes.find((node) => node.id === source);
  const targetNode = graph.nodes.find((node) => node.id === target);
  if (!sourceNode || !targetNode || source === target || graph.edges.length >= 2000) return false;
  const targetDefinition = getNodeDefinition(targetNode.type);
  if (!targetDefinition || targetDefinition.category === 'trigger') return false;
  const routesErrors = sourceNode.settings.onError === 'route' && sourceHandle === 'error';
  if (
    !routesErrors &&
    !nodeOutputs(sourceNode.type, sourceNode.config).some((h) => h.id === sourceHandle)
  )
    return false;
  if (!targetDefinition.inputs.some((h) => h.id === targetHandle)) return false;
  return !graph.edges.some(
    (edge) =>
      edge.source === source &&
      edge.sourceHandle === sourceHandle &&
      edge.target === target &&
      edge.targetHandle === targetHandle,
  );
}

export const createEditorStore = () =>
  create<EditorState>((set, get) => {
    let baseline: Snapshot = { graph: initialGraph, name: '' };
    const changed = (snapshot: Snapshot) => JSON.stringify(snapshot) !== JSON.stringify(baseline);
    const commit = (snapshot: Snapshot) =>
      set((state) => ({
        ...snapshot,
        dirty: changed(snapshot),
        past: [...state.past, { graph: state.graph, name: state.name }].slice(-HISTORY_LIMIT),
        future: [],
      }));
    return {
      graph: initialGraph,
      name: '',
      draftRevision: 1,
      selectedNodeId: null,
      dirty: false,
      past: [],
      future: [],
      load(graph, name, revision) {
        const snapshot = { graph: structuredClone(graph), name };
        baseline = snapshot;
        set({
          ...snapshot,
          draftRevision: revision,
          selectedNodeId: null,
          dirty: false,
          past: [],
          future: [],
        });
      },
      markSaved(graph, name, revision) {
        const snapshot = { graph: structuredClone(graph), name };
        baseline = snapshot;
        set((state) => ({
          draftRevision: revision,
          dirty: changed({ graph: state.graph, name: state.name }),
        }));
      },
      selectNode(id) {
        set({ selectedNodeId: id });
      },
      focusRequest: null,
      focusNode(id) {
        set((state) => ({
          selectedNodeId: id,
          focusRequest: { nodeId: id, tick: (state.focusRequest?.tick ?? 0) + 1 },
        }));
      },
      setName(name) {
        if (name !== get().name) commit({ graph: get().graph, name });
      },
      addNode(type, position) {
        const definition = getNodeDefinition(type);
        if (!definition || get().graph.nodes.length >= 200) return null;
        const id = `n_${crypto.randomUUID()}`;
        const existing = new Set(get().graph.nodes.map((node) => node.name.toLocaleLowerCase()));
        let name = definition.displayName;
        for (let number = 2; existing.has(name.toLocaleLowerCase()); number++)
          name = `${definition.displayName} ${number}`;
        const node: WorkflowGraph['nodes'][number] = {
          id,
          type,
          typeVersion: definition.typeVersion,
          name,
          position,
          config: structuredClone(definition.defaultConfig),
          credentials: {},
          settings: {},
        };
        commit({
          graph: { ...get().graph, nodes: [...get().graph.nodes, node] },
          name: get().name,
        });
        set({ selectedNodeId: id });
        return id;
      },
      renameNode(id, name) {
        const nextName = name.trim();
        const state = get();
        const current = state.graph.nodes.find((node) => node.id === id);
        if (!current || !nextName || nextName.length > 150) return false;
        if (
          state.graph.nodes.some(
            (node) =>
              node.id !== id && node.name.toLocaleLowerCase() === nextName.toLocaleLowerCase(),
          )
        )
          return false;
        if (current.name === nextName) return true;
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.map((node) => ({
              ...node,
              name: node.id === id ? nextName : node.name,
              config: replaceReferences(
                node.config,
                current.name,
                nextName,
              ) as WorkflowGraph['nodes'][number]['config'],
            })),
          },
        });
        return true;
      },
      moveNode(id, position) {
        const state = get();
        const current = state.graph.nodes.find((node) => node.id === id);
        if (!current || (current.position.x === position.x && current.position.y === position.y))
          return;
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.map((node) => (node.id === id ? { ...node, position } : node)),
          },
        });
      },
      setPositions(positions) {
        const state = get();
        if (
          !state.graph.nodes.some((node) => {
            const next = positions[node.id];
            return next && (node.position.x !== next.x || node.position.y !== next.y);
          })
        )
          return;
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.map((node) => ({
              ...node,
              position: positions[node.id] ?? node.position,
            })),
          },
        });
      },
      updateConfig(id, config) {
        const state = get();
        const current = state.graph.nodes.find((node) => node.id === id);
        if (!current || JSON.stringify(current.config) === JSON.stringify(config)) return;
        const validOutputs = new Set(nodeOutputs(current.type, config).map((handle) => handle.id));
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.map((node) => (node.id === id ? { ...node, config } : node)),
            edges: state.graph.edges.filter(
              (edge) => edge.source !== id || validOutputs.has(edge.sourceHandle),
            ),
          },
        });
      },
      setCredential(id, slot, credentialId) {
        const state = get();
        const current = state.graph.nodes.find((node) => node.id === id);
        if (!current || (current.credentials?.[slot] ?? null) === credentialId) return;
        const credentials = { ...current.credentials };
        if (credentialId) credentials[slot] = credentialId;
        else delete credentials[slot];
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.map((node) =>
              node.id === id ? { ...node, credentials } : node,
            ),
          },
        });
      },
      connect(source, sourceHandle, target, targetHandle) {
        const state = get();
        if (!canConnect(state.graph, source, sourceHandle, target, targetHandle)) return false;
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            edges: [
              ...state.graph.edges,
              { id: `e_${crypto.randomUUID()}`, source, sourceHandle, target, targetHandle },
            ],
          },
        });
        return true;
      },
      deleteNode(id) {
        const state = get();
        if (!state.graph.nodes.some((node) => node.id === id)) return;
        commit({
          name: state.name,
          graph: {
            ...state.graph,
            nodes: state.graph.nodes.filter((node) => node.id !== id),
            edges: state.graph.edges.filter((edge) => edge.source !== id && edge.target !== id),
          },
        });
        set({ selectedNodeId: null });
      },
      deleteEdge(id) {
        const state = get();
        if (!state.graph.edges.some((edge) => edge.id === id)) return;
        commit({
          name: state.name,
          graph: { ...state.graph, edges: state.graph.edges.filter((edge) => edge.id !== id) },
        });
      },
      undo() {
        const state = get();
        const previous = state.past.at(-1);
        if (!previous) return;
        set({
          ...previous,
          dirty: changed(previous),
          past: state.past.slice(0, -1),
          future: [{ graph: state.graph, name: state.name }, ...state.future],
          selectedNodeId: null,
        });
      },
      redo() {
        const state = get();
        const next = state.future[0];
        if (!next) return;
        set({
          ...next,
          dirty: changed(next),
          past: [...state.past, { graph: state.graph, name: state.name }].slice(-HISTORY_LIMIT),
          future: state.future.slice(1),
          selectedNodeId: null,
        });
      },
    };
  });

export const useEditorStore = createEditorStore();
