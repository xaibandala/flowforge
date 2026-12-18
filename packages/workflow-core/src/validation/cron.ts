import { CronExpressionParser } from 'cron-parser';

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC' },
  { name: 'day of week', min: 0, max: 7, names: 'SUN MON TUE WED THU FRI SAT' },
] as const;

function parseValue(raw: string, field: (typeof FIELDS)[number]): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  if ('names' in field) {
    const index = field.names.split(' ').indexOf(raw.toUpperCase());
    if (index !== -1) return index + field.min;
  }
  return null;
}

/**
 * Checks a standard 5-field cron expression. Returns an error message, or null when valid.
 * Six-field (seconds) expressions are refused: runs must be at least one minute apart.
 */
export function cronError(expression: string): string | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length === 6) return 'Seconds are not supported; runs must be at least 1 minute apart';
  if (parts.length !== 5) return 'Use 5 fields: minute hour day-of-month month day-of-week';

  for (const [index, part] of parts.entries()) {
    const field = FIELDS[index]!;
    for (const item of part.split(',')) {
      const match = /^(\*|[^/-]+(?:-[^/-]+)?)(?:\/(\d+))?$/.exec(item);
      if (!match) return `Invalid ${field.name} "${item}"`;
      const [, range, step] = match;
      if (step !== undefined && Number(step) < 1) return `Invalid ${field.name} step "${step}"`;
      if (range === '*') continue;
      const [from, to] = range!.split('-').map((value) => parseValue(value, field));
      const values = to === undefined ? [from] : [from, to];
      if (values.some((value) => value === null || value! < field.min || value! > field.max))
        return `${field.name} must be between ${field.min} and ${field.max}`;
      if (to !== undefined && from! > to!) return `Invalid ${field.name} range "${range}"`;
    }
  }
  return null;
}

/** True when the runtime knows the IANA time zone name. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The next `count` run times of a schedule, for the editor's preview. Uses cron-parser, the
 * library BullMQ schedules with, so the preview matches what will actually run (time zones and
 * daylight-saving changes included). Returns [] for an invalid expression or time zone, and
 * fewer than `count` dates when the expression rarely or never matches (e.g. 30 February).
 */
export function nextCronRuns(
  expression: string,
  timeZone: string,
  count = 5,
  from: Date = new Date(),
): Date[] {
  if (cronError(expression) || !isValidTimeZone(timeZone)) return [];
  try {
    const schedule = CronExpressionParser.parse(expression, { currentDate: from, tz: timeZone });
    const runs: Date[] = [];
    while (runs.length < count && schedule.hasNext()) runs.push(schedule.next().toDate());
    return runs;
  } catch {
    // cron-parser gives up when no date matches within its search limit.
    return [];
  }
}
