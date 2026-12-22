import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { cronError, isValidTimeZone, nextCronRuns } from '@flowforge/workflow-core';

/** Time zones the browser knows, for the Schedule Trigger's time zone suggestions. */
export const TIME_ZONES: string[] = (() => {
  try {
    return ['UTC', ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')];
  } catch {
    return ['UTC'];
  }
})();

/**
 * "Next 5 runs" of a schedule, shown in the schedule's own time zone and in the viewer's.
 * Uses the same cron library the worker schedules with.
 */
export function CronPreview({
  cron,
  timezone,
  now,
}: {
  cron: string;
  timezone: string;
  now?: Date;
}) {
  const problem = cronError(cron);
  if (problem || !isValidTimeZone(timezone))
    return (
      <Typography variant="body2" color="text.secondary">
        Next runs appear here once the expression and time zone are valid.
      </Typography>
    );
  const runs = nextCronRuns(cron, timezone, 5, now);
  const inZone = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });
  const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Paper component="section" variant="outlined" aria-label="Next runs" sx={{ p: 1.5 }}>
      <Typography variant="body2" component="h3" sx={{ fontWeight: 500, mb: 0.5 }}>
        Next 5 runs ({timezone})
      </Typography>
      {runs.length ? (
        <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none', typography: 'body2' }}>
          {runs.map((run) => (
            <li key={run.getTime()}>
              <time dateTime={run.toISOString()}>{inZone.format(run)}</time>
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {' '}
                · your time {local.format(run)}
              </Box>
            </li>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          This schedule never matches a date.
        </Typography>
      )}
    </Paper>
  );
}
