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
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { useTheme as useMuiTheme } from '@mui/material/styles';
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

/** Badge colours: a palette key (filled with its main/contrastText), or null for a muted badge. */
const RUN_STATUS_TONE: Record<
  NodeExecutionStatusName,
  'info' | 'secondary' | 'success' | 'error' | 'warning' | null
> = {
  PENDING: null,
  RUNNING: 'info',
  WAITING: 'secondary',
  SUCCESS: 'success',
  FAILED: 'error',
  SKIPPED: null,
  CANCELLED: 'warning',
};

const toneSx = (tone: 'info' | 'secondary' | 'success' | 'error' | 'warning' | null) =>
  tone
    ? { bgcolor: `${tone}.main`, color: `${tone}.contrastText` }
    : { bgcolor: 'action.selected', color: 'text.secondary' };

const badgeSx = {
  position: 'absolute',
  right: 8,
  px: 1,
  borderRadius: 999,
  fontSize: '0.75rem',
  fontWeight: 600,
  lineHeight: '1.25rem',
} as const;

function WorkflowNode({ data, selected }: NodeProps<CanvasNode>) {
  const definition = getNodeDefinition(data.nodeType);
  const inputs = definition?.inputs ?? [];
  const outputs = [
    ...nodeOutputs(data.nodeType, data.config),
    ...(data.settings.onError === 'route' ? [{ id: 'error', label: 'Error' }] : []),
  ];
  return (
    <Paper
      elevation={1}
      sx={{
        position: 'relative',
        minWidth: 192,
        px: 2,
        py: 1.5,
        border: 2,
        borderColor: selected ? 'primary.main' : data.errors ? 'error.main' : 'divider',
      }}
    >
      {(data.errors > 0 || data.warnings > 0) && (
        <Box
          component="span"
          sx={{ ...badgeSx, top: -12, ...toneSx(data.errors ? 'error' : 'warning') }}
        >
          {data.errors
            ? `${data.errors} ${data.errors === 1 ? 'error' : 'errors'}`
            : `${data.warnings} ${data.warnings === 1 ? 'warning' : 'warnings'}`}
        </Box>
      )}
      {data.runStatus && (
        <Box
          component="span"
          data-testid="run-status"
          sx={{
            ...badgeSx,
            right: 'auto',
            left: 8,
            bottom: -12,
            ...toneSx(RUN_STATUS_TONE[data.runStatus]),
          }}
        >
          {RUN_STATUS_LABEL[data.runStatus]}
        </Box>
      )}
      <Typography
        variant="caption"
        component="p"
        color="text.secondary"
        sx={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}
      >
        {definition?.category ?? 'Unknown'}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {data.label}
      </Typography>
      <Typography variant="caption" component="p" color="text.secondary">
        {definition?.displayName ?? data.nodeType}
      </Typography>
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
    </Paper>
  );
}

const nodeTypes = { workflowNode: WorkflowNode };

function CanvasInner({
  readOnly,
  issues,
  runStatuses,
  height,
}: {
  readOnly: boolean;
  issues: readonly ValidationIssue[];
  runStatuses?: Readonly<Record<string, NodeExecutionStatusName>>;
  height?: string;
}) {
  const { theme } = useTheme();
  const errorColor = useMuiTheme().palette.error.main;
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
                style: { stroke: errorColor, strokeWidth: 2 },
                ariaLabel: 'Invalid connection',
              }
            : {}),
        };
      }),
    [graph.edges, issues, errorColor],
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
    <Paper
      variant="outlined"
      sx={{
        height: height ?? 'min(65vh, 48rem)',
        minHeight: height ? undefined : '32rem',
        overflow: 'hidden',
      }}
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
    </Paper>
  );
}

export function WorkflowCanvas({
  readOnly = false,
  issues = [],
  runStatuses,
  height,
}: {
  readOnly?: boolean;
  issues?: readonly ValidationIssue[];
  runStatuses?: Readonly<Record<string, NodeExecutionStatusName>>;
  /** Fixed canvas height (CSS length); defaults to most of the viewport. */
  height?: string;
}) {
  return (
    <ReactFlowProvider>
      <CanvasInner readOnly={readOnly} issues={issues} runStatuses={runStatuses} height={height} />
    </ReactFlowProvider>
  );
}
