import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from '@/test/fake-socket';
import { ExecutionsPage, historyParams } from './executions-page';

vi.mock('@/lib/realtime', () => ({ useSocket: () => new FakeSocket() }));
vi.mock('@/features/workspaces/workspace-provider', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws1', role: 'VIEWER' } }),
}));
vi.mock('@/lib/api', () => ({ api: (path: string) => apiMock(path) }));
const apiMock = vi.fn();

const row = (id: number) => ({
  id: `ex${id}`,
  workflow: { id: 'wf1', name: `Flow ${id}` },
  versionNumber: 1,
  mode: 'WEBHOOK',
  status: 'SUCCESS',
  durationMs: 1500,
  startedAt: '2026-12-18T01:00:00.000Z',
  createdAt: '2026-12-18T01:00:00.000Z',
});

afterEach(() => apiMock.mockReset());

describe('ExecutionsPage', () => {
  it('builds the E1 query from the filters', () => {
    const params = historyParams(
      {
        workflowId: 'wf1',
        status: 'FAILED',
        mode: 'SCHEDULE',
        from: '2026-12-01',
        to: '2026-12-02',
      },
      'next',
    );
    expect(Object.fromEntries(params)).toEqual({
      limit: '50',
      workflowId: 'wf1',
      status: 'FAILED',
      mode: 'SCHEDULE',
      from: new Date('2026-12-01T00:00:00').toISOString(),
      to: new Date('2026-12-02T23:59:59.999').toISOString(),
      cursor: 'next',
    });
  });

  it('filters and loads more pages with the cursor', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path.includes('/workflows?')) return { data: [{ id: 'wf1', name: 'Orders' }] };
      const query = new URLSearchParams(path.split('?')[1]);
      if (query.get('cursor'))
        return { data: [row(51)], meta: { nextCursor: null, hasMore: false } };
      return {
        data: Array.from({ length: 50 }, (_, index) => row(index + 1)),
        meta: { nextCursor: 'c50', hasMore: true },
      };
    });
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <ExecutionsPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(await screen.findAllByRole('row')).toHaveLength(51); // header + 50
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('Flow 51');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith(expect.stringContaining('cursor=c50'));

    // MUI Select is a combobox with a listbox, not a native <select>.
    await userEvent.click(screen.getByRole('combobox', { name: /Status/ }));
    await userEvent.click(screen.getByRole('option', { name: 'Failed' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(expect.stringContaining('status=FAILED')),
    );
    expect(screen.getAllByText('1.5 s').length).toBeGreaterThan(0);
  });
});
