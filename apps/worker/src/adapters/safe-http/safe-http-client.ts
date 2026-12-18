import { lookup as dnsLookup } from 'node:dns/promises';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { isIP } from 'node:net';
import {
  type HttpRequest,
  type HttpResponse,
  NodeError,
  type SafeHttpClient,
} from '@flowforge/node-sdk';
import { isPublicAddress } from './ip-policy.js';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface SafeHttpOptions {
  /** Upper bound for a request's time limit, redirects included. */
  maxTimeoutMs?: number;
  /** Upper bound for a response body. */
  maxResponseBytes?: number;
  maxRedirects?: number;
  /** DNS resolution; injectable for tests. */
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  /** Address policy; injectable so tests can reach a local server. Never relax it in production. */
  isAllowedAddress?: (address: string) => boolean;
  /**
   * DEMO_MODE (R19): only these host names, or their subdomains, may be called. Checked on
   * every redirect hop, in addition to the address policy.
   */
  allowedHosts?: readonly string[];
}

export const SAFE_HTTP_DEFAULTS = {
  maxTimeoutMs: 30_000,
  maxResponseBytes: 10 * 1024 * 1024,
  maxRedirects: 5,
} as const;

/** Headers a workflow may not set: they would change routing or framing. */
const RESERVED_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'te',
  'trailer',
  'keep-alive',
  'accept-encoding',
]);
/** Dropped when a redirect leaves the original origin. */
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'x-api-key']);

const blocked = (message: string) => new NodeError('SSRF_BLOCKED', message);

async function defaultResolve(hostname: string): Promise<ResolvedAddress[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((result) => ({ address: result.address, family: result.family as 4 | 6 }));
}

/**
 * HTTP client for workflow nodes (risk R5). For each hop it resolves the host, refuses the
 * request if any resolved address is not public, and pins the connection to the checked
 * addresses, so a DNS answer that changes between check and connect (rebinding) cannot
 * redirect it. Redirects are followed by hand and checked the same way.
 */
export class NodeSafeHttpClient implements SafeHttpClient {
  private readonly maxTimeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxRedirects: number;
  private readonly resolve: (hostname: string) => Promise<ResolvedAddress[]>;
  private readonly isAllowedAddress: (address: string) => boolean;
  private readonly allowedHosts?: readonly string[];

  constructor(options: SafeHttpOptions = {}) {
    this.maxTimeoutMs = options.maxTimeoutMs ?? SAFE_HTTP_DEFAULTS.maxTimeoutMs;
    this.maxResponseBytes = options.maxResponseBytes ?? SAFE_HTTP_DEFAULTS.maxResponseBytes;
    this.maxRedirects = options.maxRedirects ?? SAFE_HTTP_DEFAULTS.maxRedirects;
    this.resolve = options.resolve ?? defaultResolve;
    this.isAllowedAddress = options.isAllowedAddress ?? isPublicAddress;
    this.allowedHosts = options.allowedHosts?.map((host) => host.toLowerCase());
  }

  async request(request: HttpRequest): Promise<HttpResponse> {
    const timeoutMs = Math.min(request.timeoutMs ?? this.maxTimeoutMs, this.maxTimeoutMs);
    const maxBytes = Math.min(
      request.maxResponseBytes ?? this.maxResponseBytes,
      this.maxResponseBytes,
    );
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

    let url = this.parseUrl(request.url);
    let method = request.method.toUpperCase();
    let body = request.body;
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      const key = name.toLowerCase();
      if (!RESERVED_HEADERS.has(key)) headers[key] = value;
    }
    headers['accept-encoding'] = 'identity'; // no decompression bombs

    try {
      for (let hop = 0; ; hop += 1) {
        const addresses = await this.check(url);
        const response = await this.send(url, method, headers, body, addresses, signal);
        const location = response.headers['location'];
        if (
          response.statusCode &&
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          location
        ) {
          response.resume();
          if (hop >= this.maxRedirects)
            throw new NodeError('TOO_MANY_REDIRECTS', `More than ${this.maxRedirects} redirects.`);
          const next = this.parseUrl(new URL(location, url).toString());
          if (next.origin !== url.origin)
            for (const name of CREDENTIAL_HEADERS) delete headers[name];
          const status = response.statusCode;
          if (
            status === 303 ||
            ((status === 301 || status === 302) && method !== 'GET' && method !== 'HEAD')
          ) {
            method = 'GET';
            body = undefined;
            delete headers['content-type'];
          }
          url = next;
          continue;
        }
        return await this.read(response, url, maxBytes);
      }
    } catch (error) {
      if (error instanceof NodeError) throw error;
      if (timeout.aborted)
        throw new NodeError('HTTP_TIMEOUT', `No complete response within ${timeoutMs} ms.`, true);
      if (signal.aborted) throw new NodeError('HTTP_ABORTED', 'The request was cancelled.');
      throw new NodeError('NETWORK_ERROR', `Request failed: ${(error as Error).message}`, true);
    }
  }

  private parseUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new NodeError('INVALID_URL', `"${raw}" is not a valid URL.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new NodeError('INVALID_URL', 'Only http and https URLs are allowed.');
    return url;
  }

  /** Resolves the host and returns its addresses only if every one of them is allowed. */
  private async check(url: URL): Promise<ResolvedAddress[]> {
    const host = url.hostname
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '')
      .toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost'))
      throw blocked('Requests to localhost are not allowed.');
    if (
      this.allowedHosts &&
      !this.allowedHosts.some((allowed) => host === allowed || host.endsWith('.' + allowed))
    )
      throw new NodeError(
        'HOST_NOT_ALLOWED',
        `The demo only allows requests to: ${this.allowedHosts.join(', ')}.`,
      );
    const literal = isIP(host);
    const addresses = literal
      ? [{ address: host, family: literal as 4 | 6 }]
      : await this.resolve(host).catch((error: Error) => {
          throw new NodeError('NETWORK_ERROR', `Could not resolve ${host}: ${error.message}`, true);
        });
    if (!addresses.length) throw new NodeError('NETWORK_ERROR', `${host} has no addresses.`, true);
    const refused = addresses.find((entry) => !this.isAllowedAddress(entry.address));
    if (refused)
      throw blocked(`${host} resolves to ${refused.address}, which is not a public address.`);
    return addresses;
  }

  private send(
    url: URL,
    method: string,
    headers: Record<string, string>,
    body: string | undefined,
    addresses: ResolvedAddress[],
    signal: AbortSignal,
  ): Promise<IncomingMessage> {
    // The socket may connect only to the addresses checked above (pinning).
    const pinned: LookupFunction = (_hostname, options, callback) => {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    };
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const outgoing = send(
        url,
        {
          method,
          headers:
            body === undefined
              ? headers
              : { ...headers, 'content-length': Buffer.byteLength(body) },
          lookup: pinned,
          signal,
          agent: false,
        },
        resolve,
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    });
  }

  private read(response: IncomingMessage, url: URL, maxBytes: number): Promise<HttpResponse> {
    const tooLarge = () =>
      new NodeError('RESPONSE_TOO_LARGE', `The response is larger than ${maxBytes} bytes.`);
    const declared = Number(response.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      response.destroy();
      return Promise.reject(tooLarge());
    }
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          reject(tooLarge()); // before destroy(), which emits 'aborted' at once
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('aborted', () => reject(new Error('The response was cut off.')));
      response.on('end', () => {
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers))
          if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value;
        resolve({
          status: response.statusCode ?? 0,
          headers,
          body: Buffer.concat(chunks).toString('utf8'),
          url: url.toString(),
        });
      });
    });
  }
}
