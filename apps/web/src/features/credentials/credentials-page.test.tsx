import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '@/lib/api';
import { CredentialsPage } from './credentials-page';

const apiMock = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  api: (path: string, options?: { method?: string; body?: unknown }) => apiMock(path, options),
}));
let role = 'EDITOR';
vi.mock('@/features/workspaces/workspace-provider', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws1', name: 'Team', role } }),
}));

const bearer = {
  id: 'c1',
  name: 'Billing API',
  type: 'httpBearer',
  createdBy: { id: 'u1', name: 'Ada' },
  lastUsedAt: null,
  createdAt: '2026-12-18T01:00:00.000Z',
  updatedAt: '2026-12-18T01:00:00.000Z',
};
const smtp = { ...bearer, id: 'c2', name: 'Mail', type: 'smtp' };

function renderPage() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <CredentialsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  role = 'EDITOR';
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
});

afterEach(() => {
  apiMock.mockReset();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

describe('CredentialsPage', () => {
  it('lists credentials and the integrations that use each type', async () => {
    apiMock.mockResolvedValue({ data: [bearer, smtp], meta: { page: 1, pageSize: 20, total: 2 } });
    renderPage();
    const row = (await screen.findByRole('rowheader', { name: 'Billing API' })).closest('tr')!;
    expect(within(row).getByText('Bearer Token')).toBeInTheDocument();
    expect(within(row).getByText('Never')).toBeInTheDocument();
    // Only SMTP can be tested.
    expect(screen.getAllByRole('button', { name: 'Test' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Integrations' })).toBeInTheDocument();
    expect(screen.getByText(/Used by: .*Send Email/)).toBeInTheDocument();
  });

  it('hides write actions from viewers and shows an empty state', async () => {
    role = 'VIEWER';
    apiMock.mockResolvedValue({ data: [], meta: { page: 1, pageSize: 20, total: 0 } });
    renderPage();
    expect(await screen.findByText(/No credentials yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add credential' })).not.toBeInTheDocument();
  });

  it('creates a credential with the fields of the chosen type', async () => {
    apiMock.mockImplementation(async (_path: string, options?: { method?: string }) =>
      options?.method === 'POST'
        ? { data: bearer }
        : { data: [], meta: { page: 1, pageSize: 20, total: 0 } },
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Add credential' }));
    await user.selectOptions(screen.getByLabelText('Type *'), 'httpBearer');
    await user.type(screen.getByLabelText('Name *'), 'Billing API');
    await user.type(screen.getByLabelText('Token *'), 'tok_123');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/credentials', {
        method: 'POST',
        body: { name: 'Billing API', type: 'httpBearer', data: { token: 'tok_123' } },
      }),
    );
    expect(await screen.findByText('Credential created.')).toBeInTheDocument();
  });

  it('edits without sending stored values back', async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'PATCH') return { data: smtp };
      if (path.endsWith('/credentials/c2'))
        return {
          data: {
            ...smtp,
            fields: ['host', 'port', 'secure', 'username', 'password', 'fromAddress'].map(
              (name) => ({ name, isSet: true }),
            ),
          },
        };
      return { data: [smtp], meta: { page: 1, pageSize: 20, total: 1 } };
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Edit Mail' }));
    const password = await screen.findByLabelText('Password');
    expect(password).toHaveAttribute('placeholder', 'Unchanged');
    expect(password).not.toBeRequired();
    await user.type(screen.getByLabelText(/^Host/), 'mail.example.com');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/workspaces/ws1/credentials/c2', {
        method: 'PATCH',
        body: { name: 'Mail', data: { host: 'mail.example.com' } },
      }),
    );
  });

  it('tests SMTP and explains why a credential cannot be deleted', async () => {
    const { ApiRequestError } = await import('@/lib/api');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.endsWith('/test'))
        return { data: { ok: true, testable: true, message: 'Connected.' } };
      if (options?.method === 'DELETE')
        throw new ApiRequestError(409, 'CREDENTIAL_IN_USE', 'In use', {
          workflows: [{ workflowId: 'w1', name: 'Orders' }],
        });
      return { data: [smtp], meta: { page: 1, pageSize: 20, total: 1 } };
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Test' }));
    expect(await screen.findByText('Mail: Connected.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete Mail' }));
    expect(await screen.findByText(/Still used by: Orders/)).toBeInTheDocument();
  });
});
