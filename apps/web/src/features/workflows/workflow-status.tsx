import Box from '@mui/material/Box';
import Chip, { type ChipProps } from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { WorkflowSummary } from './types';

const STATUS_TONE: Record<WorkflowSummary['status'], ChipProps['color']> = {
  ACTIVE: 'success',
  INACTIVE: 'warning',
  DRAFT: 'info',
  ARCHIVED: 'default',
};

/** Status chip, plus a note when the draft has changes that are not published yet. */
export function WorkflowStatus({
  workflow,
}: {
  workflow: Pick<WorkflowSummary, 'status' | 'hasUnpublishedChanges'>;
}) {
  const status = workflow.status;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Chip
        variant="outlined"
        color={STATUS_TONE[status]}
        label={status.charAt(0) + status.slice(1).toLowerCase()}
      />
      {workflow.hasUnpublishedChanges && (
        <Typography component="span" variant="caption" color="text.secondary">
          Unpublished changes
        </Typography>
      )}
    </Box>
  );
}
