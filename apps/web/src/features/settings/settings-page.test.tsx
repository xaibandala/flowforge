import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './settings-page';

const apiMock = vi.fn();
vi.mock('@/lib/api', () => ({
  api: (path: string, options?: { method?: string; body?: unknown }) => apiMock(path, options),
}));
const reload = vi.fn(async () => undefined);
vi.mock('@/features/auth/auth-provider', () => ({
  useAuth: () => ({
    session: { user: { id: 'u1', name: 'Ada', email: 'ada@example.test', emailVerified: true } },
    reload,
  }),
}));
const select = vi.fn();
vi.mock('@/features/workspaces/workspace-provider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws1', name: 'Team', role: 'OWNER', isPersonal: false },
    select,
  }),
}));

const member = (id: string, name: string, role: string) => ({
  id,
  role,
  user: {
    id: id === 'm1' ? 'u1' : `user-${id}`,
    name,
    email: `${name.toLowerCase()}@example.test`,
  },
});

afterEach(() => {
  apiMock.mockReset();
  select.mockReset();
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPage />
    </QueryClientProvider>,
  );
}

describe('SettingsPage', () => {
  it('manages members, roles, invitations and workspaces as the owner', async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'POST' && path === '/workspaces')
        return { data: { id: 'ws2', name: 'New' } };
      if (options?.method) return {};
      if (path.includes('/members'))
        return {
          data: [member('m1', 'Ada', 'OWNER'), member('m2', 'Grace', 'EDITOR')],
          meta: { page: 1, pageSize: 20, total: 2 },
        };
      if (path.includes('/invitations'))
        return {
          data: [{ id: 'i1', email: 'linus@example.test', role: 'VIEWER' }],
          meta: { page: 1, pageSize: 20, total: 1 },
        };
      return {};
    });
    const user = userEvent.setup();
    renderPage();

    const grace = (await screen.findByText('grace@example.test')).closest('li')!;
    await user.click(within(grace).getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'Admin' }));
    await user.click(within(grace).getByRole('button', { name: 'Save role' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/members/m2', {
        method: 'PATCH',
        body: { role: 'ADMIN' },
      }),
    );
    await user.click(within(grace).getByRole('button', { name: 'Remove member' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/members/m2', { method: 'DELETE' }),
    );

    await user.type(screen.getByLabelText('Teammate email *'), 'new@example.test');
    await user.click(screen.getByRole('button', { name: 'Send invitation' }));
    expect(await screen.findByText('Invitation sent.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Revoke invitation' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/invitations/i1', { method: 'DELETE' }),
    );

    const create = screen.getByRole('form', { name: 'Create workspace' });
    await user.type(within(create).getByLabelText('Workspace name *'), 'New');
    await user.click(within(create).getByRole('button', { name: 'Create workspace' }));
    await waitFor(() => expect(select).toHaveBeenCalledWith('ws2'));
    expect(reload).toHaveBeenCalled();
  });

  it('shows the error when an action fails', async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'DELETE') throw new Error('You cannot leave as the last owner.');
      if (path.includes('/members'))
        return {
          data: [member('m2', 'Grace', 'EDITOR')],
          meta: { page: 1, pageSize: 20, total: 1 },
        };
      return { data: [], meta: { page: 1, pageSize: 20, total: 0 } };
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Remove member' }));
    expect(await screen.findByText('You cannot leave as the last owner.')).toBeInTheDocument();
  });
});
