import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { FakeSocket } from '@/test/fake-socket';
import { RunPanel } from './run-panel';

const socket = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/realtime', () => ({
  useSocket: () => socket.current,
  useSocketConnected: () => true,
}));

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function details(status: string, nodes: object[], eventSeq: number) {
  return {
    data: {
      id: 'ex1',
      mode: 'TEST',
      status,
      eventSeq,
      durationMs: status === 'FAILED' ? 12 : null,
      errorCode: status === 'FAILED' ? 'NODE_ERROR' : null,
      errorMessage: status === 'FAILED' ? 'Log failed' : null,
      resumeAt: null,
      graph: { nodes: [{ id: 'log', name: 'Write log', type: 'logMessage' }] },
      nodes,
    },
  };
}

let fake: FakeSocket;
beforeEach(() => {
  setAccessToken('token');
  fake = new FakeSocket();
  socket.current = fake;
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
});

function renderPanel(props: Partial<Parameters<typeof RunPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RunPanel
          workspaceId="ws1"
          workflowId="wf1"
          published={false}
          canRun
          prepareDraft={async () => 7}
          onStatuses={() => undefined}
          {...props}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('RunPanel', () => {
  it('starts a test run, follows it live to the end, and retries it', async () => {
    const calls: { url: string; body?: unknown }[] = [];
    let finished = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options?: RequestInit) => {
        calls.push({ url, body: options?.body ? JSON.parse(String(options.body)) : undefined });
        if (url.endsWith('/workflows/wf1/execute'))
          return json({ data: { executionId: 'ex1' } }, 202);
        if (url.endsWith('/executions/ex1/retry'))
          return json({ data: { executionId: 'ex2' } }, 202);
        if (url.includes('/logs'))
          return json({ data: [], meta: { nextCursor: null, hasMore: false } });
        if (url.endsWith('/executions/ex1'))
          return json(
            finished
              ? details(
                  'FAILED',
                  [
                    {
                      nodeId: 'log',
                      status: 'FAILED',
                      error: { code: 'NODE_ERROR', message: 'boom' },
                    },
                  ],
                  4,
                )
              : details('RUNNING', [], 1),
          );
        if (url.endsWith('/executions/ex2')) return json(details('QUEUED', [], 0));
        return json({ error: { code: 'NOT_FOUND', message: 'missing' } }, 404);
      }),
    );
    const prepareDraft = vi.fn(async () => 7);
    const onStatuses = vi.fn();
    renderPanel({ prepareDraft, onStatuses });

    expect(screen.getByRole('button', { name: 'Run published' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    expect(calls[0]).toMatchObject({
      url: expect.stringContaining('/workspaces/ws1/workflows/wf1/execute'),
      body: { mode: 'TEST', expectedRevision: 7 },
    });
    await screen.findByText('Test run running');
    expect(fake.sent).toContainEqual({
      event: 'execution:join',
      body: { workspaceId: 'ws1', executionId: 'ex1' },
    });

    // Live events update the canvas statuses and logs without another request.
    const requests = calls.length;
    act(() => {
      fake.receive('node:updated', {
        executionId: 'ex1',
        nodeId: 'log',
        status: 'RUNNING',
        attempt: 1,
        seq: 2,
      });
      fake.receive('node:updated', {
        executionId: 'ex1',
        nodeId: 'log',
        status: 'RUNNING',
        attempt: 1,
        seq: 1,
      }); // stale
      fake.receive('execution:log', {
        executionId: 'ex1',
        nodeId: 'log',
        level: 'info',
        message: 'hello from the node',
        seq: 3,
        createdAt: new Date().toISOString(),
      });
    });
    await waitFor(() => expect(onStatuses).toHaveBeenLastCalledWith({ log: 'RUNNING' }));
    expect(screen.getByText(/hello from the node/)).toBeInTheDocument();
    expect(calls.length).toBe(requests);

    // The final event loads the finished run with its errors.
    finished = true;
    act(() =>
      fake.receive('execution:updated', {
        workspaceId: 'ws1',
        workflowId: 'wf1',
        executionId: 'ex1',
        status: 'FAILED',
        seq: 4,
        finishedAt: new Date().toISOString(),
      }),
    );
    await screen.findByText('Test run failed in 12 ms');
    expect(onStatuses).toHaveBeenLastCalledWith({ log: 'FAILED' });
    expect(screen.getByText(/NODE_ERROR: Log failed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Test run queued');
    expect(fake.sent).toContainEqual({ event: 'execution:leave', body: { executionId: 'ex1' } });
  });

  it('does not start a test run when saving the draft failed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ published: true, prepareDraft: async () => null });
    await userEvent.click(screen.getByRole('button', { name: 'Test run' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('No run yet.')).toBeInTheDocument();
  });
});
