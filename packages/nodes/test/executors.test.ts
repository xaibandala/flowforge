import {
  type HttpRequest,
  type HttpResponse,
  NodeError,
  type NodeContext,
  type NodeResult,
} from '@flowforge/node-sdk';
import { describe, expect, it, vi } from 'vitest';
import { getNodeDefinition } from '../src/definitions/index.js';
import { createBuiltInRegistry, evaluateCondition } from '../src/executors/index.js';

const registry = createBuiltInRegistry();

/** Runs a built-in node with a fake context; config is validated like the engine does. */
async function run(
  type: string,
  config: Record<string, unknown>,
  context: Partial<NodeContext> = {},
): Promise<NodeResult> {
  const parsed = getNodeDefinition(type)!.configSchema.parse(config);
  return registry.getExecutor(type)!.execute({
    config: parsed,
    input: undefined,
    signal: new AbortController().signal,
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    execution: { id: 'e1', workflowId: 'w1', mode: 'MANUAL' },
    http: { request: () => Promise.reject(new Error('no http in this test')) },
    credentials: { get: async () => null },
    mailer: { send: () => Promise.reject(new Error('no mailer in this test')) },
    connectedInputs: [],
    ...context,
  });
}

const output = (result: NodeResult) => (result.kind === 'success' ? result.output : undefined);
const branches = (result: NodeResult) => (result.kind === 'success' ? result.branches : undefined);

describe('trigger nodes', () => {
  it('manual trigger outputs the run input, then the test input', async () => {
    expect(output(await run('manualTrigger', {}, { input: { a: 1 } }))).toEqual({ a: 1 });
    expect(output(await run('manualTrigger', { testInput: { t: 1 } }))).toEqual({ t: 1 });
    expect(output(await run('manualTrigger', {}))).toEqual({});
  });

  it('webhook trigger removes sensitive headers and tolerates odd input', async () => {
    const input = {
      body: { id: 1 },
      headers: { Authorization: 'Bearer x', cookie: 'c', 'content-type': 'json' },
      query: { q: '1' },
    };
    expect(output(await run('webhookTrigger', { method: 'POST' }, { input }))).toEqual({
      body: { id: 1 },
      headers: { 'content-type': 'json' },
      query: { q: '1' },
    });
    expect(output(await run('webhookTrigger', {}, { input: 'junk' }))).toEqual({
      body: null,
      headers: {},
      query: {},
    });
  });

  it('schedule trigger passes the scheduler data through', async () => {
    const input = { firedAt: 'a', scheduledFor: 'b' };
    expect(
      output(await run('scheduleTrigger', { cron: '* * * * *', timezone: 'UTC' }, { input })),
    ).toEqual(input);
    expect(output(await run('scheduleTrigger', { cron: '* * * * *', timezone: 'UTC' }))).toEqual(
      {},
    );
  });
});

describe('httpRequest', () => {
  const base = {
    method: 'GET',
    url: 'https://api.example.com/items',
    headers: { Accept: 'application/json' },
    query: { page: '2' },
    body: '',
    responseType: 'json',
  };
  const respond = (response: Partial<HttpResponse>) => {
    const calls: HttpRequest[] = [];
    const http = {
      request: async (request: HttpRequest) => {
        calls.push(request);
        return { status: 200, headers: {}, body: '', url: request.url, ...response };
      },
    };
    return { calls, http };
  };

  it('sends the request through the safe client and parses JSON', async () => {
    const { calls, http } = respond({ body: '{"ok":true}', headers: { 'x-id': '1' } });
    const result = await run('httpRequest', base, { http });
    expect(output(result)).toEqual({ status: 200, headers: { 'x-id': '1' }, body: { ok: true } });
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.example.com/items?page=2',
      headers: { accept: 'application/json' },
      body: undefined,
      maxResponseBytes: 10 * 1024 * 1024,
    });
  });

  it('sends object bodies as JSON and keeps text responses as text', async () => {
    const { calls, http } = respond({ status: 201, body: 'created' });
    const result = await run(
      'httpRequest',
      { ...base, method: 'POST', body: { a: 1 }, responseType: 'text' },
      { http },
    );
    expect(output(result)).toMatchObject({ status: 201, body: 'created' });
    expect(calls[0]).toMatchObject({
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    });
    const text = respond({});
    await run('httpRequest', { ...base, method: 'PUT', body: 'raw' }, { http: text.http });
    expect(text.calls[0]?.body).toBe('raw');
  });

  it.each([
    ['not a url', 'INVALID_URL'],
    ['ftp://example.com/file', 'INVALID_URL'],
    ['', 'INVALID_URL'],
  ])('rejects the URL %j', async (url, code) => {
    await expect(run('httpRequest', { ...base, url })).rejects.toMatchObject({ code });
  });

  it('rejects a GET with a body', async () => {
    await expect(run('httpRequest', { ...base, body: 'x' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  it.each([
    [503, true],
    [429, true],
    [404, false],
    [400, false],
  ])('fails on status %i (retryable: %s)', async (status, retryable) => {
    const { http } = respond({ status, body: 'nope' });
    const error = (await run('httpRequest', base, { http }).catch((e: unknown) => e)) as NodeError;
    expect(error).toBeInstanceOf(NodeError);
    expect(error).toMatchObject({ code: `HTTP_${status}`, retryable });
  });

  it('fails on invalid JSON and passes client errors through', async () => {
    const { http } = respond({ body: '<html>' });
    await expect(run('httpRequest', base, { http })).rejects.toMatchObject({
      code: 'INVALID_JSON_RESPONSE',
    });
    const blocked = { request: () => Promise.reject(new NodeError('SSRF_BLOCKED', 'private')) };
    await expect(run('httpRequest', base, { http: blocked })).rejects.toMatchObject({
      code: 'SSRF_BLOCKED',
    });
  });
});

describe('logic nodes', () => {
  it.each([
    [1, 'equals', '1', true],
    ['a', 'notEquals', 'b', true],
    [[1, 2], 'contains', 2, true],
    ['hello', 'contains', 'ell', true],
    ['hello', 'notContains', 'x', true],
    ['hello', 'startsWith', 'he', true],
    ['hello', 'endsWith', 'lo', true],
    ['10', 'greaterThan', 9, true],
    [10, 'greaterOrEqual', 10, true],
    [1, 'lessThan', 2, true],
    [2, 'lessOrEqual', 1, false],
    ['', 'isEmpty', undefined, true],
    [{}, 'isEmpty', undefined, true],
    [[1], 'isNotEmpty', undefined, true],
    ['', 'equals', 0, false],
  ] as const)('%j %s %j is %s', (left, operator, right, expected) => {
    expect(evaluateCondition(left, operator, right)).toBe(expected);
  });

  it('IF chooses true or false with all/any and passes the input through', async () => {
    const conditions = [
      { left: 5, operator: 'greaterThan', right: 1 },
      { left: 'a', operator: 'equals', right: 'b' },
    ];
    const all = await run('ifElse', { mode: 'all', conditions }, { input: 'in' });
    expect([branches(all), output(all)]).toEqual([['false'], 'in']);
    expect(branches(await run('ifElse', { mode: 'any', conditions }))).toEqual(['true']);
    expect(branches(await run('ifElse', { mode: 'all', conditions: [] }))).toEqual(['true']);
  });

  it('IF fails on a non-numeric comparison and refuses unknown operators', async () => {
    await expect(
      run('ifElse', { mode: 'all', conditions: [{ left: 'abc', operator: 'lessThan', right: 1 }] }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      run('ifElse', { mode: 'all', conditions: [{ left: 1, operator: 'like', right: 1 }] }),
    ).rejects.toThrow();
  });

  it('Switch picks the first matching case or default', async () => {
    const cases = [
      { value: 'a', label: 'A' },
      { value: 2, label: 'Two' },
      { value: 'a', label: 'Again' },
    ];
    expect(branches(await run('switch', { value: 'a', cases }))).toEqual(['case_0']);
    expect(branches(await run('switch', { value: '2', cases }))).toEqual(['case_1']);
    expect(branches(await run('switch', { value: 'z', cases }))).toEqual(['default']);
    await expect(run('switch', { value: 'a', cases: 'nope' })).rejects.toThrow();
  });

  it('Merge combines inputs in each mode', async () => {
    const input = { in_2: 'b', in_10: 'j', in_1: 'a' };
    expect(output(await run('merge', { mode: 'append' }, { input }))).toEqual(['a', 'b', 'j']);
    expect(output(await run('merge', { mode: 'object' }, { input }))).toEqual({
      in_1: 'a',
      in_2: 'b',
      in_10: 'j',
    });
    expect(
      output(
        await run('merge', { mode: 'requireAll' }, { input, connectedInputs: ['in_1', 'in_2'] }),
      ),
    ).toEqual({ in_1: 'a', in_2: 'b', in_10: 'j' });
    await expect(
      run(
        'merge',
        { mode: 'requireAll' },
        { input: { in_1: 'a' }, connectedInputs: ['in_1', 'in_3'] },
      ),
    ).rejects.toMatchObject({ code: 'MERGE_INPUT_MISSING' });
    expect(output(await run('merge', { mode: 'append' }, { input: 'odd' }))).toEqual([]);
  });

  it('Delay waits, resumes with the input, and validates dates', async () => {
    const duration = { mode: 'duration', durationMs: 5000, until: '' };
    const waited = await run('delay', duration, { input: 'x' });
    expect(waited.kind).toBe('wait');
    if (waited.kind === 'wait') expect(waited.resumeAt.getTime()).toBeGreaterThan(Date.now());
    expect(output(await run('delay', duration, { input: 'x', resumeState: {} }))).toBe('x');

    const future = new Date(Date.now() + 60_000).toISOString();
    expect((await run('delay', { ...duration, mode: 'until', until: future })).kind).toBe('wait');
    const past = await run(
      'delay',
      { ...duration, mode: 'until', until: '2000-01-01' },
      { input: 'p' },
    );
    expect(output(past)).toBe('p');
    await expect(run('delay', { ...duration, mode: 'until', until: 'soon' })).rejects.toMatchObject(
      {
        code: 'INVALID_INPUT',
      },
    );
    const farAway = new Date(Date.now() + 40 * 24 * 3600_000).toISOString();
    await expect(
      run('delay', { ...duration, mode: 'until', until: farAway }),
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(run('delay', { ...duration, durationMs: 10 })).rejects.toThrow();
  });
});

describe('data nodes', () => {
  it('Log Message logs at the level and passes the input through', async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const result = await run('logMessage', { level: 'warn', message: { a: 1 } }, { log, input: 7 });
    expect(output(result)).toBe(7);
    expect(log.warn).toHaveBeenCalledWith('{"a":1}');
    await expect(run('logMessage', { level: 'loud', message: '' })).rejects.toThrow();
  });

  it('Transform Data maps values to paths, keeping or dropping the input', async () => {
    const mappings = [
      { outputPath: 'customer.name', expression: 'Ada' },
      { outputPath: 'items.0.id', expression: 7 },
    ];
    const input = { keep: true };
    expect(output(await run('transformData', { mappings, keepInput: true }, { input }))).toEqual({
      keep: true,
      customer: { name: 'Ada' },
      items: [{ id: 7 }],
    });
    expect(input).toEqual({ keep: true });
    expect(output(await run('transformData', { mappings, keepInput: false }, { input }))).toEqual({
      customer: { name: 'Ada' },
      items: [{ id: 7 }],
    });
  });

  it.each(['__proto__.polluted', 'a..b', 'constructor.prototype'])(
    'Transform Data refuses the output path %s',
    async (outputPath) => {
      await expect(
        run('transformData', { mappings: [{ outputPath, expression: 1 }], keepInput: false }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    },
  );

  it('Set Variables returns variables and validates keys', async () => {
    const result = await run(
      'setVariables',
      { variables: [{ key: 'total', expression: 42 }] },
      { input: 'i' },
    );
    expect(result).toEqual({ kind: 'success', output: 'i', variables: { total: 42 } });
    await expect(
      run('setVariables', { variables: [{ key: 'bad key', expression: 1 }] }),
    ).rejects.toThrow();
  });

  it('JSON Parser parses and stringifies', async () => {
    expect(output(await run('jsonParser', { mode: 'parse', source: '{"a":[1]}' }))).toEqual({
      a: [1],
    });
    expect(output(await run('jsonParser', { mode: 'stringify', source: { a: 1 } }))).toBe(
      '{"a":1}',
    );
    expect(output(await run('jsonParser', { mode: 'stringify', source: null }))).toBe('null');
    await expect(run('jsonParser', { mode: 'parse', source: '{bad' })).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
    await expect(run('jsonParser', { mode: 'parse', source: { a: 1 } })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  it('Error Handler logs the routed error and outputs the configured value', async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const input = { error: { code: 'HTTP_500', message: 'down' }, input: 1 };
    expect(output(await run('errorHandler', { level: 'error', output: '' }, { log, input }))).toBe(
      input,
    );
    expect(log.error).toHaveBeenCalledWith('Handled error HTTP_500: down');
    expect(
      output(await run('errorHandler', { level: 'info', output: { ok: false } }, { log })),
    ).toEqual({
      ok: false,
    });
    expect(log.info).toHaveBeenCalledWith('Handled error UNKNOWN: no message');
  });
});

describe('credentials in nodes', () => {
  const bound = (type: string, data: Record<string, string>) => ({
    get: async (slot: string) => (slot === 'auth' || slot === 'smtp' ? { type, data } : null),
  });

  it('adds the bound credential to HTTP requests, replacing headers of the same name', async () => {
    const seen: Record<string, string>[] = [];
    const http = {
      request: async (request: { headers?: Record<string, string> }) => {
        seen.push(request.headers ?? {});
        return { status: 200, url: 'https://api.example.com/x', headers: {}, body: '{}' };
      },
    };
    const base = {
      method: 'GET',
      url: 'https://api.example.com/x',
      headers: { Authorization: 'mine', Accept: 'json' },
      query: {},
      body: '',
      responseType: 'json',
    };
    await run('httpRequest', base, { http, credentials: bound('httpBearer', { token: 't0k' }) });
    await run('httpRequest', base, {
      http,
      credentials: bound('httpBasic', { username: 'ada', password: 'pw' }),
    });
    await run('httpRequest', base, {
      http,
      credentials: bound('httpHeader', { headerName: 'X-API-Key', value: 'k' }),
    });
    expect(seen[0]).toEqual({ authorization: 'Bearer t0k', accept: 'json' });
    expect(seen[1]!['authorization']).toBe('Basic ' + btoa('ada:pw'));
    expect(seen[2]).toMatchObject({ authorization: 'mine', 'x-api-key': 'k' });
    await expect(
      run('httpRequest', base, { http, credentials: bound('smtp', { host: 'h' }) }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' });
  });

  it('sends email through the mailer with the SMTP credential', async () => {
    const send = vi.fn(async () => ({
      messageId: '<m1>',
      accepted: ['a@x.com', 'b@y.org'],
      rejected: [],
    }));
    const smtp = bound('smtp', {
      host: 'smtp.example.com',
      port: '587',
      fromAddress: 'bot@example.com',
    });
    const result = await run(
      'sendEmail',
      { to: 'a@x.com, b@y.org', cc: ['c@z.net'], subject: 'Hi\r\nBcc: evil@x.com', text: 'Body' },
      { credentials: smtp, mailer: { send } },
    );
    expect(output(result)).toEqual({
      messageId: '<m1>',
      accepted: ['a@x.com', 'b@y.org'],
      rejected: [],
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'smtp.example.com' }),
      {
        from: 'bot@example.com',
        to: ['a@x.com', 'b@y.org'],
        cc: ['c@z.net'],
        subject: 'Hi Bcc: evil@x.com',
        text: 'Body',
      },
      expect.any(AbortSignal),
    );
  });

  it('refuses bad recipients and empty messages before connecting', async () => {
    const send = vi.fn();
    const smtp = bound('smtp', { fromAddress: 'bot@example.com' });
    const attempt = (config: Record<string, unknown>) =>
      run(
        'sendEmail',
        { to: 'a@x.com', subject: 's', text: 't', ...config },
        { credentials: smtp, mailer: { send } },
      );
    await expect(attempt({ to: '' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(attempt({ to: 'a@x.com>, <b@y.com' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(
      attempt({ to: Array.from({ length: 51 }, (_, i) => `u${i}@x.com`) }),
    ).rejects.toThrow('at most 50');
    await expect(attempt({ subject: '  ' })).rejects.toThrow('subject');
    await expect(attempt({ text: '' })).rejects.toThrow('body');
    expect(send).not.toHaveBeenCalled();
  });
});
