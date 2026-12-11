import { type HealthStatus, healthStatusSchema } from '@flowforge/shared-types';
import { queryOptions } from '@tanstack/react-query';

/**
 * Reads backend readiness. The API answers 503 with the same body when a dependency
 * is down, so the body is parsed regardless of the HTTP status.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthStatus> {
  const response = await fetch('/health/ready', {
    signal,
    headers: { Accept: 'application/json' },
  });
  const parsed = healthStatusSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error(`Unexpected health response (HTTP ${response.status})`);
  return parsed.data;
}

export const healthQuery = queryOptions({
  queryKey: ['health'],
  queryFn: ({ signal }) => fetchHealth(signal),
  refetchInterval: 15_000,
  retry: false,
});
