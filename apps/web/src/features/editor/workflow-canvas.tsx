import { useEffect, useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { getNodeDefinition, nodeOutputs } from '@flowforge/nodes';
import { useTheme } from '@/components/theme/theme-provider';
import { canConnect, useEditorStore } from './editor-store';

type CanvasNode = Node<
  { label: string; nodeType: string; config: Record<string, unknown> },
  'workflowNode'
>;

function WorkflowNode({ data, selected }: NodeProps<CanvasNode>) {
  const definition = getNodeDefinition(data.nodeType);
  const inputs = definition?.inputs ?? [];
  const outputs = nodeOutputs(data.nodeType, data.config);
  return (
    <div
      className={
        'relative min-w-48 rounded-lg border-2 bg-card px-4 py-3 text-card-foreground shadow-sm ' +
        (selected ? 'border-primary' : 'border-border')
      }
    >
      <p className="text-xs uppercase tracking-wide text-muted-foreground">
        {definition?.category ?? 'Unknown'}
      </p>
      <p className="font-semibold">{data.label}</p>
      <p className="text-xs text-muted-foreground">{definition?.displayName ?? data.nodeType}</p>
      {inputs.map((handle, index) => (
        <Handle
          key={handle.id}
          id={handle.id}
          type="target"
          position={Position.Left}
          style={{ top: `${((index + 1) / (inputs.length + 1)) * 100}%` }}
          title={handle.label}
        />
      ))}
      {outputs.map((handle, index) => (
        <Handle
          key={handle.id}
          id={handle.id}
          type="source"
          position={Position.Right}
          style={{ top: `${((index + 1) / (outputs.length + 1)) * 100}%` }}
          title={handle.label}
        />
      ))}
    </div>
  );
}

const nodeTypes = { workflowNode: WorkflowNode };

function CanvasInner({ readOnly }: { readOnly: boolean }) {
  const { theme } = useTheme();
  const graph = useEditorStore((state) => state.graph);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const { selectNode, moveNode, connect, deleteNode, deleteEdge, addNode } =
    useEditorStore.getState();
  const flow = useReactFlow<CanvasNode, Edge>();
  const graphNodes = useMemo<CanvasNode[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: 'workflowNode',
        position: node.position,
        selected: selectedNodeId === node.id,
        data: { label: node.name, nodeType: node.type, config: node.config },
      })),
    [graph.nodes, selectedNodeId],
  );
  const graphEdges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
        type: 'smoothstep',
      })),
    [graph.edges],
  );
  useEffect(() => flow.setNodes(graphNodes), [flow, graphNodes]);
  useEffect(() => flow.setEdges(graphEdges), [flow, graphEdges]);

  function onNodesChange(changes: NodeChangeset<CanvasNode>) {
    for (const change of changes.toArray()) {
      if (change.type === 'remove' && !readOnly) deleteNode(change.id);
      if (change.type === 'select' && change.selected) selectNode(change.id);
    }
  }
  function onEdgesChange(changes: EdgeChangeset<Edge>) {
    for (const change of changes.toArray())
      if (change.type === 'remove' && !readOnly) deleteEdge(change.id);
  }
  function onConnect(connection: Connection) {
    if (connection.source && connection.target)
      connect(
        connection.source,
        connection.sourceHandle ?? 'main',
        connection.target,
        connection.targetHandle ?? 'main',
      );
  }
  return (
    <div
      className="h-[min(65vh,48rem)] min-h-[32rem] overflow-hidden rounded-lg border bg-card"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const type = event.dataTransfer.getData('application/flowforge-node');
        if (!type || readOnly) return;
        addNode(type, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      }}
    >
      <ReactFlow<CanvasNode, Edge>
        forceColorMode={theme}
        defaultNodes={graphNodes}
        defaultEdges={graphEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={readOnly ? undefined : onConnect}
        isValidConnection={(connection) =>
          !readOnly &&
          canConnect(
            useEditorStore.getState().graph,
            connection.source,
            connection.sourceHandle ?? 'main',
            connection.target,
            connection.targetHandle ?? 'main',
          )
        }
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        deleteKeyCode={readOnly ? null : 'Delete'}
        elementsSelectable
        onNodeClick={(_event, node) => selectNode(node.id)}
        onPaneClick={() => selectNode(null)}
        onNodeDragStop={readOnly ? undefined : (_event, node) => moveNode(node.id, node.position)}
        fitView
      >
        <Background />
        <Controls />
        <MiniMap pannable zoomable />
      </ReactFlow>
    </div>
  );
}

export function WorkflowCanvas({ readOnly = false }: { readOnly?: boolean }) {
  return (
    <ReactFlowProvider>
      <CanvasInner readOnly={readOnly} />
    </ReactFlowProvider>
  );
}
