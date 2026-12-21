import { useState } from 'react';
import { Link } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  type CursorPage,
  type ExecutionModeName,
  type ExecutionStatusName,
  type ExecutionSummary,
  executionModeSchema,
  executionStatusSchema,
  type OffsetPage,
} from '@flowforge/shared-types';
import { controlClass } from '@/components/common/forms';
import { PageHeader } from '@/components/common/page-header';
import type { WorkflowSummary } from '@/features/workflows/types';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { formatDuration, StatusBadge } from './status-badge';
import { useWorkspaceLive } from './use-live-execution';
import { ListSkeleton } from '@/components/ui/skeleton';

export const HISTORY_PAGE_SIZE = 50;

interface Filters {
  workflowId: string;
  status: ExecutionStatusName | '';
  mode: ExecutionModeName | '';
  from: string;
  to: string;
}

/** Filters → E1 query string. Dates are local calendar days, sent as ISO instants. */
export function historyParams(filters: Filters, cursor?: string): URLSearchParams {
  const params = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
  if (filters.workflowId) params.set('workflowId', filters.workflowId);
  if (filters.status) params.set('status', filters.status);
  if (filters.mode) params.set('mode', filters.mode);
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString());
  if (filters.to) params.set('to', new Date(`${filters.to}T23:59:59.999`).toISOString());
  if (cursor) params.set('cursor', cursor);
  return params;
}

const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

/** Execution history (E1): filters, cursor pagination, live refresh. */
export function ExecutionsPage() {
  const { workspace } = useWorkspace();
  const base = `/workspaces/${workspace?.id}`;
  const [filters, setFilters] = useState<Filters>({
    workflowId: '',
    status: '',
    mode: '',
    from: '',
    to: '',
  });
  useWorkspaceLive(workspace?.id);

  const workflows = useQuery({
    queryKey: ['workflows', workspace?.id, 'all'],
    queryFn: () => api<OffsetPage<WorkflowSummary>>(`${base}/workflows?pageSize=100`),
    enabled: !!workspace,
  });
  const history = useInfiniteQuery({
    queryKey: ['executions', workspace?.id, filters],
    queryFn: ({ pageParam }) =>
      api<CursorPage<ExecutionSummary>>(`${base}/executions?${historyParams(filters, pageParam)}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
    enabled: !!workspace,
  });
  const rows = history.data?.pages.flatMap((page) => page.data) ?? [];
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  return (
    <>
      <PageHeader title="Executions" description="Every run in this workspace, newest first." />
      <form
        aria-label="Filters"
        className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => event.preventDefault()}
      >
        <label className="space-y-1 text-sm">
          <span className="font-medium">Workflow</span>
          <select
            className={controlClass}
            value={filters.workflowId}
            onChange={(event) => set('workflowId', event.target.value)}
          >
            <option value="">All workflows</option>
            {workflows.data?.data.map((workflow) => (
              <option key={workflow.id} value={workflow.id}>
                {workflow.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Status</span>
          <select
            className={controlClass}
            value={filters.status}
            onChange={(event) => set('status', event.target.value as Filters['status'])}
          >
            <option value="">Any status</option>
            {executionStatusSchema.options.map((status) => (
              <option key={status} value={status}>
                {label(status)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Trigger</span>
          <select
            className={controlClass}
            value={filters.mode}
            onChange={(event) => set('mode', event.target.value as Filters['mode'])}
          >
            <option value="">Any trigger</option>
            {executionModeSchema.options.map((mode) => (
              <option key={mode} value={mode}>
                {label(mode)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">From</span>
          <input
            type="date"
            className={controlClass}
            value={filters.from}
            onChange={(event) => set('from', event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">To</span>
          <input
            type="date"
            className={controlClass}
            value={filters.to}
            onChange={(event) => set('to', event.target.value)}
          />
        </label>
      </form>

      {history.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load executions.
        </p>
      ) : history.isPending ? (
        <ListSkeleton label="Loading executions…" rows={8} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No executions match these filters.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Workflow</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Trigger</th>
                <th className="px-3 py-2">Started</th>
                <th className="px-3 py-2">Duration</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="px-3 py-2">
                    <Link to={`/executions/${row.id}`} className="font-medium underline">
                      {row.workflow.name}
                    </Link>
                    {row.versionNumber !== null && (
                      <span className="text-muted-foreground"> · v{row.versionNumber}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={row.status} />
                  </td>
                  <td className="px-3 py-2">{label(row.mode)}</td>
                  <td className="px-3 py-2">
                    <time dateTime={row.startedAt ?? row.createdAt}>
                      {new Date(row.startedAt ?? row.createdAt).toLocaleString()}
                    </time>
                  </td>
                  <td className="px-3 py-2">{formatDuration(row.durationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history.hasNextPage && (
        <button
          type="button"
          className="mt-4 min-h-11 rounded border px-4 disabled:opacity-50"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {history.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
