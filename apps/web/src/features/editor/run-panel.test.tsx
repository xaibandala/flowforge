import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { RunPanel } from './run-panel';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function details(status: string, nodes: object[]) {
  return {
    data: {
      id: 'ex1',
      mode: 'TEST',
      status,
      durationMs: status === 'FAILED' ? 12 : null,
      errorCode: status === 'FAILED' ? 'NODE_ERROR' : null,
      errorMessage: status === 'FAILED' ? 'Log failed' : null,
      resumeAt: null,
      graph: { nodes: [{ id: 'log', name: 'Write log' }] },
      nodes,
    },
  };
}

beforeEach(() => setAccessToken('token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
});

describe('RunPanel', () => {
  it('saves, starts a test run, follows it to the end, and retries it', async () => {
    const calls: { url: string; body?: unknown }[] = [];
    let polls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options?: RequestInit) => {
        calls.push({ url, body: options?.body ? JSON.parse(String(options.body)) : undefined });
        if (url.endsWith('/workflows/wf1/execute'))
          return json({ data: { executionId: 'ex1' } }, 202);
        if (url.endsWith('/executions/ex1/retry'))
          return json({ data: { executionId: 'ex2' } }, 202);
        if (url.endsWith('/executions/ex1')) {
          polls += 1;
          return json(
            polls === 1
              ? details('RUNNING', [{ nodeId: 'log', status: 'RUNNING', error: null }])
              : details('FAILED', [
                  {
                    nodeId: 'log',
                    status: 'FAILED',
                    error: { code: 'NODE_ERROR', message: 'boom' },
                  },
                ]),
          );
        }
        if (url.endsWith('/executions/ex2')) return json(details('QUEUED', []));
        return json({ error: { code: 'NOT_FOUND', message: 'missing' } }, 404);
      }),
    );
    const prepareDraft = vi.fn(async () => 7);
    const onStatuses = vi.fn();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RunPanel
          workspaceId="ws1"
          workflowId="wf1"
          published={false}
          canRun
          prepareDraft={prepareDraft}
          onStatuses={onStatuses}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('button', { name: 'Run published' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    expect(prepareDraft).toHaveBeenCalled();
    expect(calls[0]).toMatchObject({
      url: expect.stringContaining('/workspaces/ws1/workflows/wf1/execute'),
      body: { mode: 'TEST', expectedRevision: 7 },
    });

    await screen.findByText('Test run running');
    expect(onStatuses).toHaveBeenLastCalledWith({ log: 'RUNNING' });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    await screen.findByText('Test run failed in 12 ms', {}, { timeout: 3000 });
    expect(onStatuses).toHaveBeenLastCalledWith({ log: 'FAILED' });
    expect(screen.getByText(/NODE_ERROR: Log failed/)).toBeInTheDocument();
    expect(screen.getByText('Write log')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    const pollsWhenDone = polls;

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Test run queued');
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith('/executions/ex2'))).toBe(true),
    );
    expect(polls).toBe(pollsWhenDone); // a finished run is no longer polled
  });

  it('does not start a test run when saving the draft failed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RunPanel
          workspaceId="ws1"
          workflowId="wf1"
          published
          canRun
          prepareDraft={async () => null}
          onStatuses={() => undefined}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('No run yet.')).toBeInTheDocument();
  });
});
