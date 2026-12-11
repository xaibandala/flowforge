import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SystemStatusCard } from './system-status-card';

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SystemStatusCard />
    </QueryClientProvider>,
  );
}

function mockFetch(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SystemStatusCard', () => {
  it('shows every service as operational', async () => {
    mockFetch(200, { status: 'ok', service: 'api', checks: { mysql: 'up', redis: 'up' } });
    renderCard();

    expect(await screen.findByText('MySQL')).toBeInTheDocument();
    expect(screen.getAllByText('Operational')).toHaveLength(3);
  });

  it('reads the body of a 503 response and marks the failing service', async () => {
    mockFetch(503, { status: 'error', service: 'api', checks: { mysql: 'up', redis: 'down' } });
    renderCard();

    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.getAllByText('Operational')).toHaveLength(2);
  });

  it('shows an error when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    renderCard();

    expect(await screen.findByRole('alert')).toHaveTextContent('The API is not reachable.');
  });
});
