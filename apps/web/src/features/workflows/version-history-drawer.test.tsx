import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { VersionHistoryDrawer } from './version-history-drawer';

function json(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  setAccessToken(undefined);
});

describe('VersionHistoryDrawer', () => {
  it('paginates, previews a version, and copies it to the draft', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      },
    });
    const version = {
      id: 'v1',
      versionNumber: 1,
      changeNote: null,
      publishedBy: null,
      createdAt: '2026-12-12T00:00:00Z',
      isCurrent: true,
    };
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/versions?page=1'))
        return json({ data: [version], meta: { page: 1, pageSize: 1, total: 2 } });
      if (url.endsWith('/versions?page=2'))
        return json({
          data: [{ ...version, id: 'v0', versionNumber: 0, isCurrent: false }],
          meta: { page: 2, pageSize: 1, total: 2 },
        });
      if (url.endsWith('/versions/v1'))
        return json({
          data: { ...version, graph: { schemaVersion: 1, nodes: [{ id: 'n1' }], edges: [] } },
        });
      if (url.endsWith('/versions/v1/restore') && options?.method === 'POST')
        return json({ data: {} });
      throw new Error('Unexpected request: ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('test-token');
    const onRestored = vi.fn(async () => {});
    const user = userEvent.setup();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <VersionHistoryDrawer
          base="/workspaces/ws-1/workflows/wf-1"
          workspaceId="ws-1"
          workflowId="wf-1"
          canWrite
          archived={false}
          expectedRevision={3}
          onRestored={onRestored}
        />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Version history' }));
    const drawer = screen.getByRole('dialog', { name: 'Version history' });
    expect(await within(drawer).findByText(/^Version 1/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'View details' }));
    expect(
      await within(drawer).findByText('Graph schema 1 · 1 nodes · 0 edges'),
    ).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Copy to draft' }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledOnce());
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url.endsWith('/versions/v1/restore') &&
          JSON.parse(String(options?.body)).expectedRevision === 3,
      ),
    ).toBe(true);
    await user.click(within(drawer).getByRole('button', { name: 'Next' }));
    expect(await within(drawer).findByText(/^Version 0/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(drawer).not.toHaveAttribute('open');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Version history' })).toHaveAttribute(
        'aria-expanded',
        'false',
      ),
    );
  });
});
