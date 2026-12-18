import type { ExecutionStatusName, NodeExecutionStatusName } from '@flowforge/shared-types';

const tone: Record<string, string> = {
  SUCCESS: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  FAILED: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  CANCELLED: 'bg-muted text-muted-foreground',
  RUNNING: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  WAITING: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
};

export function StatusBadge({ status }: { status: ExecutionStatusName | NodeExecutionStatusName }) {
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${tone[status] ?? 'bg-muted'}`}
    >
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}
