import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CronPreview } from './cron-preview';

describe('CronPreview', () => {
  const now = new Date('2026-03-07T10:17:30Z');

  it('lists the next five runs in the schedule time zone', () => {
    render(<CronPreview cron="0 9 * * *" timezone="Asia/Manila" now={now} />);
    const times = screen.getAllByRole('listitem').map((item) => item.querySelector('time'));
    expect(times).toHaveLength(5);
    expect(times[0]).toHaveAttribute('dateTime', '2026-03-08T01:00:00.000Z');
    expect(times[4]).toHaveAttribute('dateTime', '2026-03-12T01:00:00.000Z');
  });

  it('waits for a valid expression and time zone', () => {
    const { rerender } = render(<CronPreview cron="* * * * * *" timezone="UTC" now={now} />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    rerender(<CronPreview cron="0 9 * * *" timezone="Nowhere/Here" now={now} />);
    expect(screen.getByText(/once the expression and time zone are valid/)).toBeInTheDocument();
    rerender(<CronPreview cron="0 0 30 2 *" timezone="UTC" now={now} />);
    expect(screen.getByText('This schedule never matches a date.')).toBeInTheDocument();
  });
});
