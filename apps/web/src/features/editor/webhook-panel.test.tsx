import { execFileSync } from 'node:child_process';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { curlExample, nodeExample, WebhookPanel, type WebhookEndpoint } from './webhook-panel';

const endpoint: WebhookEndpoint = {
  nodeId: 'hook',
  nodeName: 'Order webhook',
  url: 'http://localhost:5173/api/v1/webhooks/abc',
  method: 'POST',
  requireSignature: true,
  isActive: true,
  signingSecret: "whsec_it's",
};

beforeEach(() => setAccessToken('token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
});

describe('webhook examples', () => {
  it('signs timestamp.body in the cURL example, with shell-safe quoting', () => {
    const curl = curlExample(endpoint);
    expect(curl).toContain(`SECRET='whsec_it'\\''s'`);
    expect(curl).toContain(`printf '%s.%s' "$TS" "$BODY"`);
    expect(curl).toContain('X-FlowForge-Signature: v1=$SIG');
    expect(curlExample({ ...endpoint, requireSignature: false })).not.toContain('Signature');
  });

  it('produces a Node.js example that signs the same string', () => {
    const code = nodeExample(endpoint);
    expect(code).toContain("createHmac('sha256', secret).update(`${timestamp}.${body}`)");
    expect(code).toContain(JSON.stringify(endpoint.url));
    expect(() =>
      execFileSync(process.execPath, ['--check', '--input-type=module'], { input: code }),
    ).not.toThrow();
  });
});

describe('WebhookPanel', () => {
  it('hides the secret until asked and rotates it after confirmation', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/rotate-secret'))
        return new Response(JSON.stringify({ data: { signingSecret: 'whsec_new' } }));
      return new Response(JSON.stringify({ data: [endpoint] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WebhookPanel workspaceId="ws1" workflowId="wf1" canManage />
      </QueryClientProvider>,
    );
    await screen.findByText(endpoint.url);
    expect(screen.queryByText(endpoint.signingSecret!)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show secret' }));
    expect(screen.getByText(endpoint.signingSecret!)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    await screen.findByText('Secret rotated. Update your senders.');
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/webhooks/hook/rotate-secret')),
    ).toBe(true);
  });

  it('renders nothing when the workflow has no webhook', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: [] }))),
    );
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <WebhookPanel workspaceId="ws1" workflowId="wf1" canManage={false} />
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
