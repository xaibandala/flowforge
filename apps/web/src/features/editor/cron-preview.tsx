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
      <p className="text-sm text-muted-foreground">
        Next runs appear here once the expression and time zone are valid.
      </p>
    );
  const runs = nextCronRuns(cron, timezone, 5, now);
  const inZone = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });
  const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <section aria-label="Next runs" className="space-y-1 rounded border p-3 text-sm">
      <h3 className="font-medium">Next 5 runs ({timezone})</h3>
      {runs.length ? (
        <ol className="space-y-0.5">
          {runs.map((run) => (
            <li key={run.getTime()}>
              <time dateTime={run.toISOString()}>{inZone.format(run)}</time>
              <span className="text-muted-foreground"> · your time {local.format(run)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">This schedule never matches a date.</p>
      )}
    </section>
  );
}
