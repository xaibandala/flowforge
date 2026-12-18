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
import type {
  NodeExecutionStatusName,
  ValidationIssue,
  WorkflowGraph,
} from '@flowforge/shared-types';
import { issuesFor } from './validation/use-validation';
import { useTheme } from '@/components/theme/theme-provider';
import { canConnect, useEditorStore } from './editor-store';

type CanvasNode = Node<
  {
    label: string;
    nodeType: string;
    config: Record<string, unknown>;
    settings: WorkflowGraph['nodes'][number]['settings'];
    errors: number;
    warnings: number;
    runStatus?: NodeExecutionStatusName;
  },
  'workflowNode'
>;

/** Last run's node statuses: text plus colour, so the state never depends on colour alone. */
const RUN_STATUS_LABEL: Record<NodeExecutionStatusName, string> = {
  PENDING: 'Pending',
  RUNNING: 'Running',
  WAITING: 'Waiting',
  SUCCESS: 'Success',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
  CANCELLED: 'Cancelled',
};
const RUN_STATUS_CLASS: Record<NodeExecutionStatusName, string> = {
  PENDING: 'bg-muted text-muted-foreground',
  RUNNING: 'bg-sky-200 text-sky-950 dark:bg-sky-800 dark:text-sky-50',
  WAITING: 'bg-violet-200 text-violet-950 dark:bg-violet-800 dark:text-violet-50',
  SUCCESS: 'bg-emerald-200 text-emerald-950 dark:bg-emerald-800 dark:text-emerald-50',
  FAILED: 'bg-destructive text-white',
  SKIPPED: 'bg-muted text-muted-foreground',
  CANCELLED: 'bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50',
};

function WorkflowNode({ data, selected }: NodeProps<CanvasNode>) {
  const definition = getNodeDefinition(data.nodeType);
  const inputs = definition?.inputs ?? [];
  const outputs = [
    ...nodeOutputs(data.nodeType, data.config),
    ...(data.settings.onError === 'route' ? [{ id: 'error', label: 'Error' }] : []),
  ];
  return (
    <div
      className={
        'relative min-w-48 rounded-lg border-2 bg-card px-4 py-3 text-card-foreground shadow-sm ' +
        (selected ? 'border-primary' : data.errors ? 'border-destructive' : 'border-border')
      }
    >
      {(data.errors > 0 || data.warnings > 0) && (
        <span
          className={
            'absolute -top-3 right-2 rounded-full px-2 text-xs font-semibold ' +
            (data.errors
              ? 'bg-destructive text-white'
              : 'bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50')
          }
        >
          {data.errors
            ? `${data.errors} ${data.errors === 1 ? 'error' : 'errors'}`
            : `${data.warnings} ${data.warnings === 1 ? 'warning' : 'warnings'}`}
        </span>
      )}
      {data.runStatus && (
        <span
          data-testid="run-status"
          className={
            'absolute -bottom-3 left-2 rounded-full px-2 text-xs font-semibold ' +
            RUN_STATUS_CLASS[data.runStatus]
          }
        >
          {RUN_STATUS_LABEL[data.runStatus]}
        </span>
      )}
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

function CanvasInner({
  readOnly,
  issues,
  runStatuses,
}: {
  readOnly: boolean;
  issues: readonly ValidationIssue[];
  runStatuses?: Readonly<Record<string, NodeExecutionStatusName>>;
}) {
  const { theme } = useTheme();
  const graph = useEditorStore((state) => state.graph);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const focusRequest = useEditorStore((state) => state.focusRequest);
  const { selectNode, moveNode, connect, deleteNode, deleteEdge, addNode } =
    useEditorStore.getState();
  const flow = useReactFlow<CanvasNode, Edge>();
  const graphNodes = useMemo<CanvasNode[]>(
    () =>
      graph.nodes.map((node) => {
        const own = issuesFor(issues, { nodeId: node.id });
        return {
          id: node.id,
          type: 'workflowNode',
          position: node.position,
          selected: selectedNodeId === node.id,
          data: {
            label: node.name,
            nodeType: node.type,
            config: node.config,
            settings: node.settings,
            errors: own.filter((issue) => issue.severity === 'error').length,
            warnings: own.filter((issue) => issue.severity === 'warning').length,
            runStatus: runStatuses?.[node.id],
          },
        };
      }),
    [graph.nodes, selectedNodeId, issues, runStatuses],
  );
  const graphEdges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => {
        const broken = issuesFor(issues, { edgeId: edge.id }).length > 0;
        return {
          id: edge.id,
          source: edge.source,
          sourceHandle: edge.sourceHandle,
          target: edge.target,
          targetHandle: edge.targetHandle,
          type: 'smoothstep',
          ...(broken
            ? {
                style: { stroke: 'var(--destructive)', strokeWidth: 2 },
                ariaLabel: 'Invalid connection',
              }
            : {}),
        };
      }),
    [graph.edges, issues],
  );
  useEffect(() => flow.setNodes(graphNodes), [flow, graphNodes]);
  useEffect(() => flow.setEdges(graphEdges), [flow, graphEdges]);
  useEffect(() => {
    if (focusRequest)
      void flow.fitView({ nodes: [{ id: focusRequest.nodeId }], duration: 300, maxZoom: 1.25 });
  }, [flow, focusRequest]);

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

export function WorkflowCanvas({
  readOnly = false,
  issues = [],
  runStatuses,
}: {
  readOnly?: boolean;
  issues?: readonly ValidationIssue[];
  runStatuses?: Readonly<Record<string, NodeExecutionStatusName>>;
}) {
  return (
    <ReactFlowProvider>
      <CanvasInner readOnly={readOnly} issues={issues} runStatuses={runStatuses} />
    </ReactFlowProvider>
  );
}
