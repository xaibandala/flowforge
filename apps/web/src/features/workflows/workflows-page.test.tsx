import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowsPage } from './workflows-page';

const apiMock = vi.fn();
vi.mock('@/lib/api', () => ({
  api: (path: string, options?: { method?: string; body?: unknown }) => apiMock(path, options),
}));
vi.mock('@/features/workspaces/workspace-provider', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws1', name: 'Team', role: 'EDITOR' } }),
}));

const tag = { id: 't1', name: 'Finance', color: '#336699' };
const workflow = (index: number) => ({
  id: `wf${index}`,
  name: `Flow ${index}`,
  description: null,
  status: 'DRAFT',
  hasUnpublishedChanges: false,
  publishedVersion: null,
  tags: index === 1 ? [tag] : [],
  triggerTypes: [],
  createdAt: '2026-12-18T01:00:00.000Z',
  updatedAt: '2026-12-18T01:00:00.000Z',
});

afterEach(() => apiMock.mockReset());

function renderPage() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('WorkflowsPage', () => {
  it('filters, pages and duplicates workflows', async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.endsWith('/tags')) return { data: [tag] };
      if (options?.method === 'POST') return { data: workflow(3) };
      const query = new URLSearchParams(path.split('?')[1]);
      return {
        data: query.get('page') === '2' ? [workflow(21)] : [workflow(1), workflow(2)],
        meta: { page: Number(query.get('page')), pageSize: 20, total: 21 },
      };
    });
    const user = userEvent.setup();
    renderPage();
    const first = (await screen.findByRole('link', { name: 'Flow 1' })).closest('tr')!;
    expect(within(first).getByText('Finance')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search by name'), 'Flow');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Active' }));
    await user.click(screen.getByRole('combobox', { name: 'Tag' }));
    await user.click(await screen.findByRole('option', { name: 'Finance' }));
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/workspaces/ws1/workflows?page=1&search=Flow&status=ACTIVE&tagId=t1',
        undefined,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: 'Flow 21' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous' }));

    await user.click((await screen.findAllByRole('button', { name: 'Duplicate' }))[0]!);
    expect(await screen.findByText('Workflow duplicated.')).toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/workflows/wf1/duplicate', {
      method: 'POST',
      body: {},
    });
  });

  it('creates, edits and deletes tags, and reports failures', async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'DELETE') throw new Error('Tag is in use.');
      if (options?.method) return { data: tag };
      if (path.endsWith('/tags')) return { data: [tag] };
      return { data: [], meta: { page: 1, pageSize: 20, total: 0 } };
    });
    const user = userEvent.setup();
    renderPage();
    expect(
      await screen.findByText('No workflows yet. Create one to get started.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Manage tags' }));
    await user.type(screen.getByLabelText('Tag name *'), 'Ops');
    await user.click(screen.getByRole('button', { name: 'Create tag' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/tags', {
        method: 'POST',
        body: { name: 'Ops', color: '#6366f1' },
      }),
    );

    const tags = await screen.findByRole('region', { name: 'Tags' });
    await user.click(within(tags).getByRole('button', { name: 'Edit Finance' }));
    await user.click(await screen.findByRole('button', { name: 'Save tag' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/tags/t1', {
        method: 'PATCH',
        body: { name: 'Finance', color: '#336699' },
      }),
    );

    await user.click(within(tags).getByRole('button', { name: 'Delete Finance' }));
    expect(await screen.findByText('Tag is in use.')).toBeInTheDocument();
  });

  it('closes the edit form when the tag being edited is deleted', async () => {
    let tagList = [tag];
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'DELETE') {
        tagList = [];
        return undefined;
      }
      if (path.endsWith('/tags')) return { data: tagList };
      return { data: [], meta: { page: 1, pageSize: 20, total: 0 } };
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Manage tags' }));
    const tags = await screen.findByRole('region', { name: 'Tags' });
    await user.click(within(tags).getByRole('button', { name: 'Edit Finance' }));
    expect(await screen.findByRole('button', { name: 'Save tag' })).toBeInTheDocument();

    await user.click(within(tags).getByRole('button', { name: 'Delete Finance' }));
    expect(await screen.findByText('Tag deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save tag' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create tag' })).toBeInTheDocument();
  });
});
