import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import { visuallyHidden } from '@/components/common/forms';

export { Skeleton };

/** Placeholder rows for a list or table that is loading; announces `label` to screen readers. */
export function ListSkeleton({ label, rows = 5 }: { label: string; rows?: number }) {
  return (
    <Paper variant="outlined" role="status" sx={{ p: 2 }}>
      <Box component="span" sx={visuallyHidden}>
        {label}
      </Box>
      {Array.from({ length: rows }, (_, index) => (
        <Box key={index} aria-hidden sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1 }}>
          <Skeleton variant="rounded" height={14} sx={{ width: '33%' }} />
          <Skeleton variant="rounded" height={14} sx={{ width: '20%' }} />
          <Skeleton variant="rounded" height={14} width={64} sx={{ ml: 'auto' }} />
        </Box>
      ))}
    </Paper>
  );
}
