import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  FINISHED_EXECUTION_STATUSES,
  hasPermission,
  type NodeExecutionDetails,
} from '@flowforge/shared-types';
import { PageHeader } from '@/components/common/page-header';
import { useEditorStore } from '@/features/editor/editor-store';
import { WorkflowCanvas } from '@/features/editor/workflow-canvas';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { LogList } from './log-list';
import { formatDuration, StatusBadge } from './status-badge';
import { useLiveExecution } from './use-live-execution';

const json = (value: unknown) => JSON.stringify(value, null, 2) ?? 'null';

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
      <p role="alert" className="text-sm text-destructive">
        Execution not found.
      </p>
    );
  if (!execution) return <p className="text-sm text-muted-foreground">Loading execution…</p>;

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
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={execution.status} />
            <span className="text-sm">{formatDuration(execution.durationMs)}</span>
            {canRun && !finished && (
              <button
                type="button"
                className="min-h-11 rounded border px-3"
                onClick={() => void act('cancel')}
              >
                Cancel
              </button>
            )}
            {canRun && (execution.status === 'FAILED' || execution.status === 'CANCELLED') && (
              <button
                type="button"
                className="min-h-11 rounded border px-3"
                onClick={() => void act('retry')}
              >
                Retry
              </button>
            )}
            <Link
              to={`/workflows/${execution.workflow.id}/edit`}
              className="min-h-11 content-center underline"
            >
              Open workflow
            </Link>
          </div>
        }
      />
      <p className="mb-3 text-xs text-muted-foreground">
        {connected ? 'Live' : 'Reconnecting… the page reloads the run when the connection returns.'}
      </p>
      {message && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {message}
        </p>
      )}
      {execution.errorMessage && (
        <p className="mb-3 text-sm text-destructive">
          {execution.errorCode}: {execution.errorMessage}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="h-[28rem] overflow-hidden rounded-lg border">
          <WorkflowCanvas readOnly runStatuses={statuses} />
        </div>
        <section aria-label="Nodes" className="space-y-2">
          <h2 className="font-semibold">Nodes</h2>
          <ul className="space-y-1">
            {execution.nodes.map((item) => (
              <li key={item.nodeId}>
                <button
                  type="button"
                  aria-pressed={selected === item.nodeId}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded border px-3 text-left text-sm aria-pressed:bg-accent"
                  onClick={() => setSelected(item.nodeId)}
                >
                  <span className="truncate">{nameOf(item.nodeId)}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {formatDuration(item.durationMs)}
                    </span>
                    <StatusBadge status={item.status} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <div className="space-y-2 text-sm">
              <h3 className="font-medium">{nameOf(selected)}</h3>
              {node.isPending ? (
                <p className="text-muted-foreground">Loading node…</p>
              ) : node.data ? (
                <>
                  {node.data.data.error && (
                    <p className="text-destructive">
                      {node.data.data.error.code}: {node.data.data.error.message}
                    </p>
                  )}
                  <h4 className="font-medium">Input</h4>
                  <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs">
                    {json(node.data.data.input)}
                  </pre>
                  <h4 className="font-medium">Output</h4>
                  <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs">
                    {json(node.data.data.output)}
                  </pre>
                </>
              ) : (
                <p className="text-muted-foreground">No data for this node.</p>
              )}
            </div>
          )}
        </section>
      </div>
      <section aria-label="Execution logs" className="mt-4 space-y-2">
        <h2 className="font-semibold">Logs</h2>
        <LogList logs={logs} graph={execution.graph} className="max-h-80" />
      </section>
    </>
  );
}
