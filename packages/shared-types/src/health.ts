import { z } from 'zod';

export const dependencyStatusSchema = z.enum(['up', 'down']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

/** Response of `GET /health/ready`. `status` is `ok` only when every check is `up`. */
export const healthStatusSchema = z.object({
  status: z.enum(['ok', 'error']),
  service: z.string(),
  checks: z.record(z.string(), dependencyStatusSchema),
});
export type HealthStatus = z.infer<typeof healthStatusSchema>;

export function summarizeHealth(
  service: string,
  checks: Record<string, DependencyStatus>,
): HealthStatus {
  const allUp = Object.values(checks).every((status) => status === 'up');
  return { status: allUp ? 'ok' : 'error', service, checks };
}
