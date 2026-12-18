import { describe, expect, it } from 'vitest';
import { cronError, nextCronRuns } from '../src/index.js';

const iso = (dates: Date[]) => dates.map((date) => date.toISOString());

describe('nextCronRuns', () => {
  const from = new Date('2026-03-07T10:17:30Z');

  it('lists the next runs in UTC', () => {
    expect(iso(nextCronRuns('*/15 * * * *', 'UTC', 3, from))).toEqual([
      '2026-03-07T10:30:00.000Z',
      '2026-03-07T10:45:00.000Z',
      '2026-03-07T11:00:00.000Z',
    ]);
    expect(nextCronRuns('0 9 * * MON', 'UTC', 5, from)).toHaveLength(5);
  });

  it('applies the time zone', () => {
    // 09:00 in Manila (UTC+8, no daylight saving) is 01:00 UTC.
    expect(iso(nextCronRuns('0 9 * * *', 'Asia/Manila', 2, from))).toEqual([
      '2026-03-08T01:00:00.000Z',
      '2026-03-09T01:00:00.000Z',
    ]);
  });

  it('follows daylight-saving changes', () => {
    // New York moves from UTC-5 to UTC-4 on 8 March 2026: 09:00 local shifts by an hour in UTC.
    expect(iso(nextCronRuns('0 9 * * *', 'America/New_York', 2, from))).toEqual([
      '2026-03-07T14:00:00.000Z',
      '2026-03-08T13:00:00.000Z',
    ]);
  });

  it('returns nothing for invalid input or impossible dates', () => {
    expect(nextCronRuns('nope', 'UTC')).toEqual([]);
    expect(nextCronRuns('* * * * * *', 'UTC')).toEqual([]);
    expect(nextCronRuns('0 9 * * *', 'Mars/Olympus')).toEqual([]);
    expect(nextCronRuns('0 0 30 2 *', 'UTC')).toEqual([]);
  });

  it('agrees with the validator on the minimum interval', () => {
    expect(cronError('* * * * *')).toBeNull();
    expect(nextCronRuns('* * * * *', 'UTC', 2, from)).toHaveLength(2);
  });
});
