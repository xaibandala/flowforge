import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { Providers } from './providers';
import { routes } from './routes';

const user = {
  id: 'user-1',
  name: 'Ada',
  email: 'ada@example.test',
  emailVerified: true,
  createdAt: '2026-12-12T00:00:00Z',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function mockApi(signedIn: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh'))
        return signedIn
          ? json({ data: { accessToken: 'session' } })
          : json({ error: { code: 'INVALID_REFRESH_TOKEN' } }, 401);
      if (url.endsWith('/auth/me'))
        return json({
          data: {
            user,
            workspaces: [
              {
                id: 'workspace-1',
                name: 'Ada workspace',
                role: 'OWNER',
                isPersonal: true,
                slug: 'ada',
                memberCount: 1,
              },
            ],
          },
        });
      return json({ status: 'ok', service: 'api', checks: {} });
    }),
  );
}
function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
  localStorage.removeItem('flowforge-workspace');
});

describe('routes', () => {
  it('restores the session and renders the dashboard and workspace switcher', async () => {
    mockApi(true);
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Active workspace' })).toHaveTextContent(
      'Ada workspace',
    );
  });

  it('redirects signed-out users to accessible sign-in fields', async () => {
    mockApi(false);
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email or local username *')).toHaveAttribute(
      'autocomplete',
      'username',
    );
    expect(screen.getByLabelText('Password *')).toHaveAttribute('autocomplete', 'current-password');
  });

  it('submits registration with shared validation and new-password autofill', async () => {
    const events = userEvent.setup();
    mockApi(false);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh'))
        return json({ error: { code: 'INVALID_REFRESH_TOKEN' } }, 401);
      if (url.endsWith('/auth/register')) return json({ data: { user, accessToken: 'new' } }, 201);
      if (url.endsWith('/auth/me')) return json({ data: { user, workspaces: [] } });
      return json({ status: 'ok', service: 'api', checks: {} });
    });
    renderAt('/register');
    await screen.findByRole('heading', { name: 'Create your account' });
    expect(screen.getByLabelText('Password *')).toHaveAttribute('autocomplete', 'new-password');
    await events.type(screen.getByLabelText('Name *'), 'Ada');
    await events.type(screen.getByLabelText('Email *'), 'ada@example.test');
    await events.type(screen.getByLabelText('Password *'), 'A unique password 992!');
    await events.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/auth/register',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('shows server errors without losing form input and lets users reveal passwords', async () => {
    const events = userEvent.setup();
    mockApi(false);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/auth/login')
        ? json(
            { error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } },
            401,
          )
        : json({ error: { code: 'INVALID_REFRESH_TOKEN' } }, 401),
    );
    renderAt('/login');
    await screen.findByRole('heading', { name: 'Welcome back' });
    await events.type(screen.getByLabelText('Email or local username *'), 'ada@example.test');
    await events.type(screen.getByLabelText('Password *'), 'wrong password');
    await events.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password *')).toHaveAttribute('type', 'text');
    await events.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(screen.getByLabelText('Email or local username *')).toHaveValue('ada@example.test');
  });

  it('shows a not-found page for unknown URLs', async () => {
    mockApi(false);
    renderAt('/no-such-page');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
