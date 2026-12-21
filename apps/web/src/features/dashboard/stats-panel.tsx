import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { StatsQuery, WorkspaceStats } from '@flowforge/shared-types';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDuration } from '@/features/executions/status-badge';
import { useWorkspaceLive } from '@/features/executions/use-live-execution';
import { api } from '@/lib/api';
import { Skeleton } from '@/components/ui/skeleton';

const RANGES: { value: StatsQuery['range']; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 1000) / 10}%`;
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/** S1 stats with a runs-per-day chart; refreshes live as runs finish. */
export function StatsPanel({ workspaceId }: { workspaceId: string }) {
  const [range, setRange] = useState<StatsQuery['range']>('7d');
  useWorkspaceLive(workspaceId);
  const stats = useQuery({
    queryKey: ['stats', workspaceId, range],
    queryFn: () => api<{ data: WorkspaceStats }>(`/workspaces/${workspaceId}/stats?range=${range}`),
  });
  const data = stats.data?.data;

  return (
    <section aria-label="Statistics" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Executions</h2>
        <div role="group" aria-label="Range" className="flex gap-1">
          {RANGES.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={range === item.value}
              className="min-h-9 rounded border px-3 text-sm aria-pressed:bg-accent"
              onClick={() => setRange(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {stats.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load statistics.
        </p>
      ) : !data ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">Loading statistics…</span>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-20 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Runs" value={data.totals.executions} />
            <Tile label="Success rate" value={formatRate(data.totals.successRate)} />
            <Tile label="Average duration" value={formatDuration(data.avgDurationMs)} />
            <Tile label="Active workflows" value={data.activeWorkflows} />
          </div>
          <figure className="rounded-lg border bg-card p-4">
            <figcaption className="mb-2 text-sm font-medium">Runs per day (UTC)</figcaption>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.byDay}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(date: string) => date.slice(5)}
                    fontSize={12}
                  />
                  <YAxis allowDecimals={false} fontSize={12} width={32} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="success" name="Succeeded" stackId="runs" fill="#059669" />
                  <Bar dataKey="failed" name="Failed" stackId="runs" fill="#dc2626" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <table className="sr-only">
              <caption>Runs per day</caption>
              <tbody>
                {data.byDay.map((day) => (
                  <tr key={day.date}>
                    <th>{day.date}</th>
                    <td>{day.success} succeeded</td>
                    <td>{day.failed} failed</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </figure>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">Most failures</h3>
              {data.topFailingWorkflows.length ? (
                <ol className="space-y-1 text-sm">
                  {data.topFailingWorkflows.map((item) => (
                    <li key={item.workflowId} className="flex justify-between gap-2">
                      <Link to={`/workflows/${item.workflowId}`} className="truncate underline">
                        {item.name}
                      </Link>
                      <span className="tabular-nums">{item.failures}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">No failures in this range.</p>
              )}
            </div>
            <div className="rounded-lg border bg-card p-4 text-sm">
              <h3 className="mb-2 font-medium">Queue (whole system)</h3>
              <p>
                {data.queue.waiting} waiting · {data.queue.active} running · {data.queue.delayed}{' '}
                delayed
              </p>
              <Link to="/executions" className="mt-2 inline-block underline">
                View all executions
              </Link>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
