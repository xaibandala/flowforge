import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ListItemButton from '@mui/material/ListItemButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import {
  FINISHED_EXECUTION_STATUSES,
  hasPermission,
  type NodeExecutionDetails,
} from '@flowforge/shared-types';
import { PageHeader } from '@/components/common/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useEditorStore } from '@/features/editor/editor-store';
import { WorkflowCanvas } from '@/features/editor/workflow-canvas';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { LogList } from './log-list';
import { formatDuration, StatusBadge } from './status-badge';
import { useLiveExecution } from './use-live-execution';

const json = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null';

const codeBlock = {
  m: 0,
  p: 1,
  maxHeight: '12rem',
  overflow: 'auto',
  borderRadius: 1,
  bgcolor: 'action.hover',
  fontFamily: 'monospace',
  fontSize: '0.75rem',
} as const;

/** One execution (E2–E6): graph with live statuses, node input/output, logs, retry/cancel. */
export function ExecutionDetailsPage() {
  const { executionId: currentId = null } = useParams();
  const navigate = useNavigate();
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? '';
  const { execution: query, logs, connected } = useLiveExecution(workspaceId, currentId);
  const execution = query.data?.data;
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const canRun = !!workspace && hasPermission(workspace.role, 'executions.run');

  useEffect(() => {
    if (execution) useEditorStore.getState().load(execution.graph, execution.workflow.name, 0);
  }, [execution?.id, execution?.graph]); // eslint-disable-line react-hooks/exhaustive-deps

  const node = useQuery({
    queryKey: ['execution-node', workspaceId, currentId, selected, execution?.eventSeq],
    queryFn: () =>
      api<{ data: NodeExecutionDetails }>(
        `/workspaces/${workspaceId}/executions/${currentId}/nodes/${encodeURIComponent(selected!)}`,
      ),
    enabled: !!selected && !!execution?.nodes.some((item) => item.nodeId === selected),
  });

  if (query.isError)
    return (
      <Alert severity="error" role="alert">
        Execution not found.
      </Alert>
    );
  if (!execution)
    return (
      <Box role="status">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Loading execution…
        </Typography>
        <Skeleton variant="rounded" height={448} aria-hidden />
      </Box>
    );

  const finished = FINISHED_EXECUTION_STATUSES.includes(execution.status);
  const statuses = Object.fromEntries(execution.nodes.map((item) => [item.nodeId, item.status]));
  const nameOf = (nodeId: string) =>
    execution.graph.nodes.find((item) => item.id === nodeId)?.name ?? nodeId;

  async function act(action: 'cancel' | 'retry') {
    setMessage('');
    try {
      const result = await api<{ data: { executionId?: string } }>(
        `/workspaces/${workspaceId}/executions/${currentId}/${action}`,
        { method: 'POST' },
      );
      if (action === 'retry' && result.data.executionId) {
        setSelected(null);
        void navigate(`/executions/${result.data.executionId}`);
      } else await query.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request failed.');
    }
  }

  return (
    <>
      <PageHeader
        title={execution.workflow.name}
        description={`${execution.mode.toLowerCase()} run${execution.versionNumber !== null ? ` of version ${execution.versionNumber}` : ' of the draft'} · ${new Date(execution.createdAt).toLocaleString()}`}
        actions={
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <StatusBadge status={execution.status} />
            <Typography variant="body2">{formatDuration(execution.durationMs)}</Typography>
            {canRun && !finished && (
              <Button variant="outlined" onClick={() => void act('cancel')}>
                Cancel
              </Button>
            )}
            {canRun && (execution.status === 'FAILED' || execution.status === 'CANCELLED') && (
              <Button variant="outlined" onClick={() => void act('retry')}>
                Retry
              </Button>
            )}
            <Button component={RouterLink} to={`/workflows/${execution.workflow.id}/edit`}>
              Open workflow
            </Button>
          </Stack>
        }
      />
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1.5 }}>
        {connected ? 'Live' : 'Reconnecting… the page reloads the run when the connection returns.'}
      </Typography>
      {message && (
        <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
          {message}
        </Alert>
      )}
      {execution.errorMessage && (
        <Typography variant="body2" color="error" sx={{ mb: 1.5 }}>
          {execution.errorCode}: {execution.errorMessage}
        </Typography>
      )}
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: { xs: '1fr', xl: 'minmax(0, 1fr) 24rem' },
        }}
      >
        <WorkflowCanvas readOnly runStatuses={statuses} height="28rem" />
        <Stack component="section" aria-label="Nodes" spacing={1}>
          <Typography variant="h3" component="h2">
            Nodes
          </Typography>
          <Stack component="ul" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {execution.nodes.map((item) => (
              <li key={item.nodeId}>
                <ListItemButton
                  component="button"
                  type="button"
                  aria-pressed={selected === item.nodeId}
                  selected={selected === item.nodeId}
                  onClick={() => setSelected(item.nodeId)}
                  sx={{
                    width: '100%',
                    minHeight: 44,
                    textAlign: 'left',
                    gap: 1,
                    justifyContent: 'space-between',
                    border: 1,
                    borderColor: 'divider',
                    fontSize: '0.875rem',
                  }}
                >
                  <Box
                    component="span"
                    sx={{
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {nameOf(item.nodeId)}
                  </Box>
                  <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption" color="text.secondary" component="span">
                      {formatDuration(item.durationMs)}
                    </Typography>
                    <StatusBadge status={item.status} />
                  </Box>
                </ListItemButton>
              </li>
            ))}
          </Stack>
          {selected && (
            <Paper variant="outlined" sx={{ p: 1.5 }}>
              <Stack spacing={1}>
                <Typography variant="h4" component="h3">
                  {nameOf(selected)}
                </Typography>
                {node.isPending ? (
                  <Typography variant="body2" color="text.secondary">
                    Loading node…
                  </Typography>
                ) : node.data ? (
                  <>
                    {node.data.data.error && (
                      <Typography variant="body2" color="error">
                        {node.data.data.error.code}: {node.data.data.error.message}
                      </Typography>
                    )}
                    <Typography variant="body2" component="h4" sx={{ fontWeight: 500 }}>
                      Input
                    </Typography>
                    <Box component="pre" sx={codeBlock}>
                      {json(node.data.data.input)}
                    </Box>
                    <Typography variant="body2" component="h4" sx={{ fontWeight: 500 }}>
                      Output
                    </Typography>
                    <Box component="pre" sx={codeBlock}>
                      {json(node.data.data.output)}
                    </Box>
                  </>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No data for this node.
                  </Typography>
                )}
              </Stack>
            </Paper>
          )}
        </Stack>
      </Box>
      <Stack component="section" aria-label="Execution logs" spacing={1} sx={{ mt: 2 }}>
        <Typography variant="h3" component="h2">
          Logs
        </Typography>
        <LogList logs={logs} graph={execution.graph} maxHeight="20rem" />
      </Stack>
    </>
  );
}
