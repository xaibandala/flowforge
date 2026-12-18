import { useEffect, useState } from 'react';
import { Link } from 'react-router';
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
    <section aria-label="Run" className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">Run</h2>
        {canRun && (
          <>
            <button
              type="button"
              className="min-h-11 rounded border px-3 disabled:opacity-50"
              disabled={starting}
              onClick={() => void start('TEST')}
            >
              Test run
            </button>
            <button
              type="button"
              className="min-h-11 rounded border px-3 disabled:opacity-50"
              disabled={starting || !published}
              title={published ? 'Runs the published version' : 'Publish the workflow first'}
              onClick={() => void start('MANUAL')}
            >
              Run published
            </button>
          </>
        )}
        {execution && !finished && canRun && (
          <button
            type="button"
            className="min-h-11 rounded border px-3"
            onClick={() => void act('cancel')}
          >
            Cancel
          </button>
        )}
        {execution &&
          (execution.status === 'FAILED' || execution.status === 'CANCELLED') &&
          canRun && (
            <button
              type="button"
              className="min-h-11 rounded border px-3"
              onClick={() => void act('retry')}
            >
              Retry
            </button>
          )}
      </div>
      <p role="status" className="text-sm">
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
      </p>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {execution?.errorMessage && (
        <p className="text-sm text-destructive">
          {execution.errorCode}: {execution.errorMessage}
        </p>
      )}
      {executionId && (
        <p className="text-xs text-muted-foreground">
          {connected ? 'Live' : 'Reconnecting… (checking every few seconds)'} ·{' '}
          <Link to={`/executions/${executionId}`} className="underline">
            Open details
          </Link>
        </p>
      )}
      {failedNodes.length > 0 && (
        <ul className="space-y-1 text-sm">
          {failedNodes.map((node) => (
            <li key={node.nodeId}>
              <span className="font-medium">
                {execution?.graph.nodes.find((item) => item.id === node.nodeId)?.name ??
                  node.nodeId}
              </span>
              : {node.error?.code} {node.error?.message}
            </li>
          ))}
        </ul>
      )}
      {executionId && (
        <details open className="text-sm">
          <summary className="cursor-pointer font-medium">Logs ({logs.length})</summary>
          <LogList logs={logs} graph={execution?.graph} className="mt-2 max-h-56" />
        </details>
      )}
    </section>
  );
}

function describe(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === 'WORKFLOW_INVALID')
    return 'Fix the problems in this workflow before running it.';
  return error instanceof Error ? error.message : 'The request failed.';
}
