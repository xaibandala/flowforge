import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NodeError } from '@flowforge/node-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isPublicAddress,
  NodeSafeHttpClient,
  type ResolvedAddress,
} from '../src/adapters/safe-http/index.js';

/** Fake DNS: test names map to fixed answers, so no real lookups happen. */
const DNS: Record<string, string[]> = {
  'api.test': ['127.0.0.1'],
  'other.test': ['127.0.0.1'],
  'internal.test': ['10.0.0.5'],
  'metadata.test': ['169.254.169.254'],
  'mixed.test': ['93.184.216.34', '192.168.0.10'],
  'v6-loopback.test': ['::1'],
};
async function resolve(hostname: string): Promise<ResolvedAddress[]> {
  const answers = DNS[hostname];
  if (!answers) throw new Error('ENOTFOUND');
  return answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
}

/** The real policy, plus the local test server (and only it). */
const localTestServer = (address: string) => address === '127.0.0.1' || isPublicAddress(address);

async function codeOf(promise: Promise<unknown>): Promise<{ code: string; retryable: boolean }> {
  const error = await promise.then(
    () => {
      throw new Error('expected the request to fail');
    },
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(NodeError);
  const { code, retryable } = error as NodeError;
  return { code, retryable };
}

describe('isPublicAddress', () => {
  it.each([
    '93.184.216.34',
    '8.8.8.8',
    '172.15.255.255',
    '172.32.0.1',
    '2606:4700::1111',
    '[2a00:1450::1]',
  ])('allows %s', (address) => expect(isPublicAddress(address)).toBe(true));

  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '[::1]',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '::127.0.0.1',
    '64:ff9b::a00:1',
    '2002:c0a8:101::',
    'fe80::1',
    'fe80::1%eth0',
    'fd00::1',
    'fc00::1',
    'ff02::1',
    '2001:db8::1',
    'localhost',
    'not-an-ip',
  ])('refuses %s', (address) => expect(isPublicAddress(address)).toBe(false));
});

describe('NodeSafeHttpClient', () => {
  let server: Server;
  let second: Server;
  let port: number;
  let secondPort: number;
  const seen: { url?: string; method?: string; headers: IncomingHttpHeaders; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        seen.push({ url: req.url, method: req.method, headers: req.headers, body });
        const url = new URL(req.url ?? '/', 'http://x');
        const go = (status: number, location: string) => res.writeHead(status, { location }).end();
        switch (url.pathname) {
          case '/json':
            return res
              .writeHead(200, { 'content-type': 'application/json', 'x-id': ['a', 'b'] })
              .end('{"ok":true}');
          case '/to-metadata':
            return go(302, 'http://169.254.169.254/latest/meta-data/');
          case '/to-internal':
            return go(301, 'http://internal.test/admin');
          case '/to-v6':
            return go(307, 'http://[::ffff:127.0.0.1]/');
          case '/to-decimal':
            return go(302, 'http://167772161/'); // decimal 10.0.0.1
          case '/post-redirect':
            return go(302, '/json');
          case '/keep-method':
            return go(307, '/json');
          case '/cross-origin':
            return go(302, `http://other.test:${secondPort}/json`);
          case '/loop':
            return go(302, '/loop');
          case '/hang':
            return; // never answers
          case '/declared-large':
            return res.writeHead(200, { 'content-length': '5000' }).end('x'.repeat(5000));
          case '/streamed-large':
            res.writeHead(200);
            for (let i = 0; i < 10; i += 1) res.write('y'.repeat(500));
            return res.end();
          default:
            return res.writeHead(404).end('missing');
        }
      });
    });
    second = createServer((req, res) => {
      seen.push({ url: req.url, method: req.method, headers: req.headers, body: '' });
      res.writeHead(200).end('{}');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    await new Promise<void>((done) => second.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
    secondPort = (second.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await new Promise((done) => second.close(done));
  });

  const client = new NodeSafeHttpClient({
    resolve,
    isAllowedAddress: localTestServer,
    maxTimeoutMs: 1_000,
    maxResponseBytes: 1_000,
    maxRedirects: 3,
  });
  const strict = new NodeSafeHttpClient({ resolve, maxTimeoutMs: 1_000 });
  const at = (path: string) => `http://api.test:${port}${path}`;

  describe('blocks private destinations', () => {
    it.each([
      'http://127.0.0.1/',
      'http://localhost/',
      'http://LOCALHOST./',
      'http://app.localhost/',
      'http://10.0.0.1/',
      'http://172.16.0.1/',
      'http://192.168.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fd00::1]/',
      'http://2130706433/', // decimal 127.0.0.1
      'http://0177.0.0.1/', // octal
      'http://0x7f.0.0.1/', // hex
      'http://127.1/', // short form
      'http://0.0.0.0/',
      'http://internal.test/', // DNS name resolving to a private address
      'http://metadata.test/',
      'http://mixed.test/', // one private answer is enough
      'http://v6-loopback.test/',
    ])('%s', async (url) => {
      expect(await codeOf(strict.request({ method: 'GET', url }))).toEqual({
        code: 'SSRF_BLOCKED',
        retryable: false,
      });
    });

    it.each(['/to-metadata', '/to-internal', '/to-v6', '/to-decimal'])(
      'a redirect from a public host via %s',
      async (path) => {
        expect((await codeOf(client.request({ method: 'GET', url: at(path) }))).code).toBe(
          'SSRF_BLOCKED',
        );
      },
    );
  });

  it('connects to the checked address and returns the response', async () => {
    const response = await client.request({
      method: 'GET',
      url: at('/json?page=2'),
      headers: { Accept: 'application/json', Host: 'evil.test', 'Accept-Encoding': 'gzip' },
    });
    expect(response).toMatchObject({ status: 200, body: '{"ok":true}', url: at('/json?page=2') });
    expect(response.headers['x-id']).toBe('a, b');
    const request = seen.at(-1)!;
    expect(request.headers).toMatchObject({
      accept: 'application/json',
      host: `api.test:${port}`,
      'accept-encoding': 'identity',
    });
  });

  it('follows redirects, switching POST to GET only where HTTP says so', async () => {
    seen.length = 0;
    await client.request({ method: 'POST', url: at('/post-redirect'), body: 'data' });
    expect(seen.map((request) => [request.method, request.url, request.body])).toEqual([
      ['POST', '/post-redirect', 'data'],
      ['GET', '/json', ''],
    ]);
    seen.length = 0;
    await client.request({ method: 'POST', url: at('/keep-method'), body: 'data' });
    expect(seen.at(-1)).toMatchObject({ method: 'POST', body: 'data' });
  });

  it('drops credentials when a redirect leaves the origin', async () => {
    seen.length = 0;
    await client.request({
      method: 'GET',
      url: at('/cross-origin'),
      headers: { Authorization: 'Bearer secret', 'X-Trace': 't' },
    });
    expect(seen[0]?.headers['authorization']).toBe('Bearer secret');
    expect(seen[1]?.headers['authorization']).toBeUndefined();
    expect(seen[1]?.headers['x-trace']).toBe('t');
  });

  it('allows only listed hosts in DEMO_MODE, on every redirect hop', async () => {
    const demo = new NodeSafeHttpClient({
      resolve,
      isAllowedAddress: localTestServer,
      allowedHosts: ['API.test'],
    });
    expect((await demo.request({ method: 'GET', url: at('/json') })).status).toBe(200);
    const other = `http://other.test:${port}/json`;
    expect(await codeOf(demo.request({ method: 'GET', url: other }))).toEqual({
      code: 'HOST_NOT_ALLOWED',
      retryable: false,
    });
    // A listed host may not redirect to an unlisted one.
    expect((await codeOf(demo.request({ method: 'GET', url: at('/cross-origin') }))).code).toBe(
      'HOST_NOT_ALLOWED',
    );
  });

  it('stops after too many redirects', async () => {
    expect((await codeOf(client.request({ method: 'GET', url: at('/loop') }))).code).toBe(
      'TOO_MANY_REDIRECTS',
    );
  });

  it('enforces the time limit, also when the request asks for more', async () => {
    const started = Date.now();
    const short = client.request({ method: 'GET', url: at('/hang'), timeoutMs: 200 });
    expect(await codeOf(short)).toEqual({ code: 'HTTP_TIMEOUT', retryable: true });
    expect(Date.now() - started).toBeLessThan(900);
    const capped = client.request({ method: 'GET', url: at('/hang'), timeoutMs: 60_000 });
    expect((await codeOf(capped)).code).toBe('HTTP_TIMEOUT');
  });

  it('stops on cancellation', async () => {
    const controller = new AbortController();
    const pending = client.request({ method: 'GET', url: at('/hang'), signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    expect((await codeOf(pending)).code).toBe('HTTP_ABORTED');
  });

  it.each(['/declared-large', '/streamed-large'])('enforces the size limit (%s)', async (path) => {
    expect(await codeOf(client.request({ method: 'GET', url: at(path) }))).toEqual({
      code: 'RESPONSE_TOO_LARGE',
      retryable: false,
    });
    const roomy = new NodeSafeHttpClient({ resolve, isAllowedAddress: localTestServer });
    const response = await roomy.request({
      method: 'GET',
      url: at(path),
      maxResponseBytes: 10_000,
    });
    expect(response.body).toHaveLength(5000);
  });

  it('rejects bad URLs and unknown hosts', async () => {
    expect((await codeOf(client.request({ method: 'GET', url: 'nope' }))).code).toBe('INVALID_URL');
    expect((await codeOf(client.request({ method: 'GET', url: 'file:///etc/passwd' }))).code).toBe(
      'INVALID_URL',
    );
    expect(await codeOf(client.request({ method: 'GET', url: 'http://unknown.test/' }))).toEqual({
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  });
});
