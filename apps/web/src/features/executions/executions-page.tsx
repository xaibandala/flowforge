import { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import {
  type CursorPage,
  type ExecutionModeName,
  type ExecutionStatusName,
  type ExecutionSummary,
  executionModeSchema,
  executionStatusSchema,
  type OffsetPage,
} from '@flowforge/shared-types';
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

/** Selects show their empty option ("All workflows") instead of an unshrunk label. */
const selectSlots = { inputLabel: { shrink: true }, select: { displayEmpty: true } } as const;
const dateSlots = { inputLabel: { shrink: true } } as const;
const headCell = { textTransform: 'uppercase' } as const;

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
      <Box
        component="form"
        aria-label="Filters"
        onSubmit={(event) => event.preventDefault()}
        sx={{
          mb: 2,
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(5, 1fr)' },
        }}
      >
        <TextField
          select
          label="Workflow"
          value={filters.workflowId}
          onChange={(event) => set('workflowId', event.target.value)}
          slotProps={selectSlots}
        >
          <MenuItem value="">All workflows</MenuItem>
          {workflows.data?.data.map((workflow) => (
            <MenuItem key={workflow.id} value={workflow.id}>
              {workflow.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          label="Status"
          value={filters.status}
          onChange={(event) => set('status', event.target.value as Filters['status'])}
          slotProps={selectSlots}
        >
          <MenuItem value="">Any status</MenuItem>
          {executionStatusSchema.options.map((status) => (
            <MenuItem key={status} value={status}>
              {label(status)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          label="Trigger"
          value={filters.mode}
          onChange={(event) => set('mode', event.target.value as Filters['mode'])}
          slotProps={selectSlots}
        >
          <MenuItem value="">Any trigger</MenuItem>
          {executionModeSchema.options.map((mode) => (
            <MenuItem key={mode} value={mode}>
              {label(mode)}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          type="date"
          label="From"
          value={filters.from}
          onChange={(event) => set('from', event.target.value)}
          slotProps={dateSlots}
        />
        <TextField
          type="date"
          label="To"
          value={filters.to}
          onChange={(event) => set('to', event.target.value)}
          slotProps={dateSlots}
        />
      </Box>

      {history.isError ? (
        <Alert severity="error" role="alert">
          Could not load executions.
        </Alert>
      ) : history.isLoading ? (
        <ListSkeleton label="Loading executions…" rows={8} />
      ) : rows.length === 0 ? (
        <Paper
          variant="outlined"
          sx={{ p: 4, textAlign: 'center', borderStyle: 'dashed', borderRadius: 3 }}
        >
          <Typography variant="body2" color="text.secondary">
            No executions match these filters.
          </Typography>
        </Paper>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead sx={{ bgcolor: 'action.hover' }}>
              <TableRow>
                <TableCell sx={headCell}>Workflow</TableCell>
                <TableCell sx={headCell}>Status</TableCell>
                <TableCell sx={headCell}>Trigger</TableCell>
                <TableCell sx={headCell}>Started</TableCell>
                <TableCell sx={headCell}>Duration</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell>
                    <Link
                      component={RouterLink}
                      to={`/executions/${row.id}`}
                      sx={{ fontWeight: 500 }}
                    >
                      {row.workflow.name}
                    </Link>
                    {row.versionNumber !== null && (
                      <Box component="span" sx={{ color: 'text.secondary' }}>
                        {' '}
                        · v{row.versionNumber}
                      </Box>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={row.status} />
                  </TableCell>
                  <TableCell>{label(row.mode)}</TableCell>
                  <TableCell>
                    <time dateTime={row.startedAt ?? row.createdAt}>
                      {new Date(row.startedAt ?? row.createdAt).toLocaleString()}
                    </time>
                  </TableCell>
                  <TableCell>{formatDuration(row.durationMs)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {history.hasNextPage && (
        <Button
          variant="outlined"
          sx={{ mt: 2 }}
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {history.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </>
  );
}
