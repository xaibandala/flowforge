import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { FlaskConical, Play } from 'lucide-react';
import { FINISHED_EXECUTION_STATUSES, type NodeExecutionStatusName } from '@flowforge/shared-types';
import { ApiRequestError, api } from '@/lib/api';
import { LogList } from '@/features/executions/log-list';
import { useLiveExecution } from '@/features/executions/use-live-execution';

interface RunPanelProps {
  workspaceId: string;
  workflowId: string;
  /** Whether a published version exists (enables "Run published"). */
  published: boolean;
  canRun: boolean;
  /** Saves pending draft changes and returns the revision to test, or null when saving failed. */
  prepareDraft: () => Promise<number | null>;
  onStatuses: (statuses: Record<string, NodeExecutionStatusName> | undefined) => void;
}

/**
 * Starts manual and test runs (F13), follows the run live over Socket.IO (node statuses on the
 * canvas, logs below), and offers cancel (E5) and retry (E6).
 */
export function RunPanel({
  workspaceId,
  workflowId,
  published,
  canRun,
  prepareDraft,
  onStatuses,
}: RunPanelProps) {
  const base = `/workspaces/${workspaceId}`;
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState('');

  const { execution: run, logs, connected } = useLiveExecution(workspaceId, executionId);
  const execution = run.data?.data;
  const finished = !!execution && FINISHED_EXECUTION_STATUSES.includes(execution.status);

  useEffect(() => {
    onStatuses(
      execution
        ? Object.fromEntries(execution.nodes.map((node) => [node.nodeId, node.status]))
        : undefined,
    );
  }, [execution, onStatuses]);

  async function start(mode: 'TEST' | 'MANUAL') {
    if (starting) return;
    setStarting(true);
    setMessage('');
    try {
      const expectedRevision = mode === 'TEST' ? await prepareDraft() : undefined;
      if (mode === 'TEST' && expectedRevision === null) return;
      const result = await api<{ data: { executionId: string } }>(
        `${base}/workflows/${workflowId}/execute`,
        { method: 'POST', body: { mode, ...(expectedRevision ? { expectedRevision } : {}) } },
      );
      setExecutionId(result.data.executionId);
    } catch (error) {
      setMessage(describe(error));
    } finally {
      setStarting(false);
    }
  }

  async function act(action: 'cancel' | 'retry') {
    if (!executionId) return;
    setMessage('');
    try {
      const result = await api<{ data: { executionId?: string } }>(
        `${base}/executions/${executionId}/${action}`,
        { method: 'POST' },
      );
      if (action === 'retry' && result.data.executionId) setExecutionId(result.data.executionId);
      else await run.refetch();
    } catch (error) {
      setMessage(describe(error));
    }
  }

  const failedNodes = execution?.nodes.filter((node) => node.error) ?? [];

  return (
    <Paper component="section" variant="outlined" aria-label="Run" sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Stack
          direction="row"
          spacing={1.5}
          useFlexGap
          sx={{ flexWrap: 'wrap', alignItems: 'center' }}
        >
          <Typography variant="h3" component="h2">
            Run
          </Typography>
          {canRun && (
            <>
              <Button
                variant="outlined"
                startIcon={<FlaskConical size={16} />}
                disabled={starting}
                onClick={() => void start('TEST')}
              >
                Test run
              </Button>
              {/* A disabled button gets no pointer events, so the hint sits on a wrapper. */}
              <Box
                component="span"
                title={published ? 'Runs the published version' : 'Publish the workflow first'}
                sx={{ display: 'inline-flex' }}
              >
                <Button
                  variant="outlined"
                  startIcon={<Play size={16} />}
                  disabled={starting || !published}
                  onClick={() => void start('MANUAL')}
                >
                  Run published
                </Button>
              </Box>
            </>
          )}
          {execution && !finished && canRun && (
            <Button variant="outlined" color="inherit" onClick={() => void act('cancel')}>
              Cancel
            </Button>
          )}
          {execution &&
            (execution.status === 'FAILED' || execution.status === 'CANCELLED') &&
            canRun && (
              <Button variant="outlined" onClick={() => void act('retry')}>
                Retry
              </Button>
            )}
        </Stack>
        <Typography role="status" variant="body2">
          {starting
            ? 'Starting...'
            : execution
              ? `${execution.mode === 'TEST' ? 'Test run' : 'Run'} ${execution.status.toLowerCase()}` +
                (execution.durationMs !== null ? ` in ${execution.durationMs} ms` : '') +
                (execution.status === 'WAITING' && execution.resumeAt
                  ? `, resumes at ${new Date(execution.resumeAt).toLocaleTimeString()}`
                  : '')
              : executionId
                ? 'Loading run...'
                : 'No run yet.'}
        </Typography>
        {message && (
          <Alert severity="error" role="alert">
            {message}
          </Alert>
        )}
        {execution?.errorMessage && (
          <Typography variant="body2" color="error">
            {execution.errorCode}: {execution.errorMessage}
          </Typography>
        )}
        {executionId && (
          <Typography variant="caption" component="p" color="text.secondary">
            {connected ? 'Live' : 'Reconnecting… (checking every few seconds)'} ·{' '}
            <Link component={RouterLink} to={`/executions/${executionId}`}>
              Open details
            </Link>
          </Typography>
        )}
        {failedNodes.length > 0 && (
          <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', typography: 'body2' }}>
            {failedNodes.map((node) => (
              <li key={node.nodeId}>
                <Box component="span" sx={{ fontWeight: 500 }}>
                  {execution?.graph.nodes.find((item) => item.id === node.nodeId)?.name ??
                    node.nodeId}
                </Box>
                : {node.error?.code} {node.error?.message}
              </li>
            ))}
          </Box>
        )}
        {executionId && (
          <Box component="details" open sx={{ typography: 'body2' }}>
            <Box component="summary" sx={{ cursor: 'pointer', fontWeight: 500, mb: 1 }}>
              Logs ({logs.length})
            </Box>
            <LogList logs={logs} graph={execution?.graph} maxHeight="14rem" />
          </Box>
        )}
      </Stack>
    </Paper>
  );
}

function describe(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === 'WORKFLOW_INVALID')
    return 'Fix the problems in this workflow before running it.';
  return error instanceof Error ? error.message : 'The request failed.';
}
