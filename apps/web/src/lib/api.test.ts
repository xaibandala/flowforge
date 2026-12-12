import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError, refreshAccessToken, setAccessToken } from './api';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
beforeEach(() => {
  setAccessToken(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
});

describe('API session handling', () => {
  it('shares one refresh for parallel requests and sends the resulting bearer token', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        await Promise.resolve();
        return json({ data: { accessToken: 'fresh' } });
      }
      expect(options?.headers).toMatchObject({ Authorization: 'Bearer fresh' });
      return json({ data: url });
    });
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([api('/auth/me'), api('/workspaces')]);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('retries a request once after an expired access token', async () => {
    setAccessToken('expired');
    const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
      if (_url.endsWith('/auth/refresh')) return json({ data: { accessToken: 'renewed' } });
      if ((options?.headers as Record<string, string>)?.Authorization === 'Bearer expired')
        return json({ error: { code: 'TOKEN_EXPIRED' } }, 401);
      return json({ data: 'ok' });
    });
    vi.stubGlobal('fetch', fetchMock);
    expect(await api('/auth/me')).toEqual({ data: 'ok' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry permission failures or invalid bearer tokens', async () => {
    setAccessToken('invalid');
    const fetchMock = vi.fn(async () =>
      json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid token' } }, 401),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(api('/auth/me')).rejects.toBeInstanceOf(ApiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates failed refreshes and permits a later new session', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({ error: { code: 'INVALID_REFRESH_TOKEN', message: 'Sign in' } }, 401),
      )
      .mockResolvedValueOnce(json({ data: { accessToken: 'new session' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(refreshAccessToken()).rejects.toThrow('Sign in');
    await expect(refreshAccessToken()).resolves.toBeUndefined();
  });

  it('never attaches a bearer token to public requests and handles 204', async () => {
    setAccessToken('private');
    const fetchMock = vi.fn(async (_url: string, options: RequestInit) => {
      expect(options.headers).not.toHaveProperty('Authorization');
      expect(options.credentials).toBe('include');
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      api('/auth/logout', { method: 'POST', public: true, body: {} }),
    ).resolves.toBeUndefined();
  });
});
