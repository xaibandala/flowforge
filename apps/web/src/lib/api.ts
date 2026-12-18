import { API_PREFIX } from '@flowforge/shared-types';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

let accessToken: string | undefined;
let refreshPending: Promise<void> | undefined;

export function setAccessToken(token: string | undefined) {
  accessToken = token;
}

async function readResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  if (!response.ok)
    throw new ApiRequestError(
      response.status,
      body.error?.code ?? 'HTTP_ERROR',
      body.error?.message ?? 'The request failed.',
      body.error?.details,
    );
  return body as T;
}

/** One rotation at a time, including across tabs when Web Locks is available. */
export function refreshAccessToken(): Promise<void> {
  if (!refreshPending) {
    const rotate = async () => {
      const response = await fetch('/' + API_PREFIX + '/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      const body = await readResponse<{ data: { accessToken: string } }>(response);
      accessToken = body.data.accessToken;
    };
    refreshPending = (
      typeof navigator !== 'undefined' && navigator.locks
        ? navigator.locks.request('flowforge-refresh', rotate)
        : rotate()
    )
      .catch((error: unknown) => {
        accessToken = undefined;
        throw error;
      })
      .finally(() => {
        refreshPending = undefined;
      });
  }
  return refreshPending;
}

/** The current access token, refreshing it first when there is none (Socket.IO handshake). */
export async function getAccessToken(): Promise<string | undefined> {
  if (!accessToken) await refreshAccessToken();
  return accessToken;
}

/** Drops the token so the next request or handshake refreshes it. */
export function forgetAccessToken() {
  accessToken = undefined;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  public?: boolean;
  signal?: AbortSignal;
}

/** Tokens stay in memory. Cookies are sent only to the same-origin API. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!options.public && !accessToken) await refreshAccessToken();
  const sentToken = accessToken;
  const send = () =>
    fetch('/' + API_PREFIX + path, {
      method: options.method ?? 'GET',
      credentials: 'include',
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(!options.public && accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  let response = await send();
  if (!options.public && response.status === 401) {
    const errorBody = await response
      .clone()
      .json()
      .catch(() => null);
    if (errorBody?.error?.code === 'TOKEN_EXPIRED') {
      // A parallel request may already have refreshed this token.
      if (accessToken === sentToken) await refreshAccessToken();
      response = await send();
    }
  }
  return readResponse<T>(response);
}
