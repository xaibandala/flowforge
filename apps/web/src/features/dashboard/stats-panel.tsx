import { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Link from '@mui/material/Link';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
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
import { visuallyHidden } from '@/components/common/forms';
import { Skeleton } from '@/components/ui/skeleton';

const RANGES: { value: StatsQuery['range']; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

const TILE_GRID = {
  display: 'grid',
  gap: 1.5,
  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' },
} as const;

export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 1000) / 10}%`;
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <Card sx={{ p: 2 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography
        sx={{ mt: 0.5, fontSize: '1.5rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </Typography>
    </Card>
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
    <Box
      component="section"
      aria-label="Statistics"
      sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}
    >
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
        }}
      >
        <Typography variant="h2">Executions</Typography>
        <ToggleButtonGroup
          exclusive
          size="small"
          aria-label="Range"
          value={range}
          onChange={(_, value: StatsQuery['range'] | null) => {
            if (value) setRange(value);
          }}
        >
          {RANGES.map((item) => (
            <ToggleButton
              key={item.value}
              value={item.value}
              sx={{ px: 1.5, textTransform: 'none' }}
            >
              {item.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>
      {stats.isError ? (
        <Alert severity="error" role="alert">
          Could not load statistics.
        </Alert>
      ) : !data ? (
        <Box role="status" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box component="span" sx={visuallyHidden}>
            Loading statistics…
          </Box>
          <Box sx={TILE_GRID}>
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} variant="rounded" height={80} sx={{ borderRadius: 3 }} />
            ))}
          </Box>
          <Skeleton variant="rounded" height={256} sx={{ borderRadius: 3 }} />
        </Box>
      ) : (
        <>
          <Box sx={TILE_GRID}>
            <Tile label="Runs" value={data.totals.executions} />
            <Tile label="Success rate" value={formatRate(data.totals.successRate)} />
            <Tile label="Average duration" value={formatDuration(data.avgDurationMs)} />
            <Tile label="Active workflows" value={data.activeWorkflows} />
          </Box>
          <Card component="figure" sx={{ m: 0, p: 2 }}>
            <Typography component="figcaption" variant="body2" sx={{ mb: 1, fontWeight: 500 }}>
              Runs per day (UTC)
            </Typography>
            <Box sx={{ height: 256 }}>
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
                  <Bar dataKey="success" name="Succeeded" stackId="runs" fill="#46d369" />
                  <Bar dataKey="failed" name="Failed" stackId="runs" fill="#e50914" />
                </BarChart>
              </ResponsiveContainer>
            </Box>
            <Box component="table" sx={visuallyHidden}>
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
            </Box>
          </Card>
          <Box
            sx={{
              display: 'grid',
              gap: 1.5,
              gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, 1fr)' },
            }}
          >
            <Card sx={{ p: 2 }}>
              <Typography variant="h4" component="h3" sx={{ mb: 1, fontSize: '0.875rem' }}>
                Most failures
              </Typography>
              {data.topFailingWorkflows.length ? (
                <Box
                  component="ol"
                  sx={{
                    m: 0,
                    p: 0,
                    listStyle: 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                    typography: 'body2',
                  }}
                >
                  {data.topFailingWorkflows.map((item) => (
                    <Box
                      component="li"
                      key={item.workflowId}
                      sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}
                    >
                      <Link component={RouterLink} to={`/workflows/${item.workflowId}`} noWrap>
                        {item.name}
                      </Link>
                      <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {item.failures}
                      </Box>
                    </Box>
                  ))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  No failures in this range.
                </Typography>
              )}
            </Card>
            <Card sx={{ p: 2 }}>
              <Typography variant="h4" component="h3" sx={{ mb: 1, fontSize: '0.875rem' }}>
                Queue (whole system)
              </Typography>
              <Typography variant="body2">
                {data.queue.waiting} waiting · {data.queue.active} running · {data.queue.delayed}{' '}
                delayed
              </Typography>
              <Link
                component={RouterLink}
                to="/executions"
                variant="body2"
                sx={{ mt: 1, display: 'inline-block' }}
              >
                View all executions
              </Link>
            </Card>
          </Box>
        </>
      )}
    </Box>
  );
}
