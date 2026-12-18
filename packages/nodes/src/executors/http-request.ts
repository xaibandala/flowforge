import { NodeError, type NodeExecutor } from '@flowforge/node-sdk';
import { invalidInput, isPlainObject, toText } from './shared.js';

/** Response size limit for the HTTP Request node (engine doc §7). */
export const HTTP_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

interface HttpRequestConfig {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body?: unknown;
  responseType: 'json' | 'text';
}

/**
 * Calls an HTTP endpoint through the SSRF-safe client. 5xx and 429 responses fail as
 * retryable; other non-2xx responses fail at once. Output: `{ status, headers, body }`.
 */
export const httpRequest: NodeExecutor<HttpRequestConfig> = {
  type: 'httpRequest',
  async execute({ config, http, signal, credentials }) {
    let url: URL;
    try {
      url = new URL(config.url);
    } catch {
      throw new NodeError('INVALID_URL', `"${config.url}" is not a valid URL.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new NodeError('INVALID_URL', 'Only http and https URLs are allowed.');
    for (const [name, value] of Object.entries(config.query)) url.searchParams.append(name, value);

    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(config.headers)) headers[name.toLowerCase()] = value;
    let body: string | undefined;
    if (config.method !== 'GET' && config.body !== undefined && config.body !== '') {
      if (typeof config.body === 'string') body = config.body;
      else {
        body = JSON.stringify(config.body);
        headers['content-type'] ??= 'application/json';
      }
    }
    if (config.method === 'GET' && config.body !== undefined && config.body !== '')
      throw invalidInput('A GET request cannot have a body.');
    Object.assign(headers, authHeaders(await credentials.get('auth')));

    const response = await http.request({
      method: config.method,
      url: url.toString(),
      headers,
      body,
      maxResponseBytes: HTTP_MAX_RESPONSE_BYTES,
      signal,
    });

    if (response.status < 200 || response.status >= 300) {
      const retryable = response.status >= 500 || response.status === 429;
      throw new NodeError(
        `HTTP_${response.status}`,
        `The server answered ${response.status}: ${toText(response.body).slice(0, 200)}`,
        retryable,
      );
    }

    let parsed: unknown = response.body;
    if (config.responseType === 'json' && response.body !== '') {
      try {
        parsed = JSON.parse(response.body) as unknown;
      } catch {
        throw new NodeError('INVALID_JSON_RESPONSE', 'The response is not valid JSON.');
      }
    }
    return {
      kind: 'success',
      output: {
        status: response.status,
        headers: isPlainObject(response.headers) ? response.headers : {},
        body: parsed,
      },
    };
  },
};

/** Headers from the bound credential; they replace headers of the same name in the config. */
export function authHeaders(
  credential: { type: string; data: Record<string, string> } | null,
): Record<string, string> {
  if (!credential) return {};
  const { type, data } = credential;
  if (type === 'httpBasic')
    return {
      authorization: `Basic ${base64(`${data['username']}:${data['password']}`)}`,
    };
  if (type === 'httpBearer') return { authorization: `Bearer ${data['token']}` };
  if (type === 'httpHeader')
    return { [String(data['headerName']).toLowerCase()]: String(data['value']) };
  throw new NodeError(
    'INVALID_CREDENTIAL',
    `A ${type} credential cannot authenticate HTTP requests.`,
  );
}

/** UTF-8 → base64 without Node's Buffer (this package also builds for the browser). */
function base64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
