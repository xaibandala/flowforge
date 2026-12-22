import Chip, { type ChipProps } from '@mui/material/Chip';
import type { ExecutionStatusName, NodeExecutionStatusName } from '@flowforge/shared-types';

const tone: Record<string, ChipProps['color']> = {
  SUCCESS: 'success',
  FAILED: 'error',
  CANCELLED: 'default',
  RUNNING: 'info',
  WAITING: 'warning',
  QUEUED: 'default',
  PENDING: 'default',
  SKIPPED: 'default',
};

export function StatusBadge({ status }: { status: ExecutionStatusName | NodeExecutionStatusName }) {
  return (
    <Chip
      variant="outlined"
      color={tone[status] ?? 'default'}
      label={status.charAt(0) + status.slice(1).toLowerCase()}
    />
  );
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}
