/**
 * Queue contract between the API (producer) and the worker (consumer), system architecture §4.
 * Payloads carry IDs only; the database is the source of truth (ADR-0002).
 */

export const QUEUE_NAMES = {
  executions: 'executions',
  maintenance: 'maintenance',
  triggers: 'triggers',
  credentialTests: 'credential-tests',
} as const;

/** Lower runs first: interactive runs before webhooks before schedules. */
export const EXECUTION_PRIORITY = {
  MANUAL: 1,
  TEST: 1,
  RETRY: 1,
  WEBHOOK: 2,
  SCHEDULE: 3,
} as const;

export interface ExecutionJob {
  executionId: string;
  /** Set by reconciliation for an execution stuck RUNNING whose worker is gone. */
  recover?: boolean;
}

export type MaintenanceJobName = 'reconcile';

/**
 * `exec-{id}`: one job per execution; BullMQ ignores an add while a job with this ID exists.
 * (The schema doc wrote `exec:{id}`, but BullMQ 6 rejects `:` in custom job IDs.)
 */
export function executionJobId(executionId: string): string {
  return `exec-${executionId}`;
}

/** `exec-{id}-resume-{n}`; `n` changes per wait, so each resume is its own job. */
export function resumeJobId(executionId: string, resumeAt: Date): string {
  return `exec-${executionId}-resume-${resumeAt.getTime()}`;
}

/** Pub/sub channel: the API asks the worker holding a RUNNING execution to stop it. */
export const CANCEL_CHANNEL = 'ff:executions:cancel';
/**
 * Redis key prefix of the Socket.IO adapter (API) and emitter (worker). Both must agree;
 * it follows `QUEUE_PREFIX` so separate environments sharing one Redis stay apart.
 */
export function realtimeKey(queuePrefix: string): string {
  return `${queuePrefix}:io`;
}

/**
 * The BullMQ lock must outlast the longest node (5 min timeout) so a slow node is not
 * treated as a stalled job (system architecture §4, R17).
 */
export const EXECUTION_LOCK_MS = 6 * 60 * 1000;

/**
 * Default options for execution jobs (BullMQ `JobsOptions` shape, kept dependency-free).
 * A failed attempt (for example the database was briefly unreachable) is retried, and the
 * retry recovers the execution where it stopped. Finished jobs are kept for a while so a
 * duplicate add of `exec-{id}` is ignored, then removed.
 */
export const EXECUTION_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 3600, count: 5_000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5_000 },
} as const;

/** Payload of a schedule firing on the `triggers` queue. */
export interface TriggerJob {
  scheduledTriggerId: string;
}

export interface ScheduleSpec {
  id: string;
  cronExpression: string;
  timezone: string;
}

/**
 * Arguments for `queue.upsertJobScheduler` (R12): the scheduler ID is the scheduled trigger's
 * ID, so every API and worker instance writes the same scheduler and none duplicates it.
 * BullMQ creates one job per occurrence with ID `repeat:{id}:{millis}`, so two workers cannot
 * both take the same occurrence.
 */
export function scheduleJobScheduler(trigger: ScheduleSpec) {
  return [
    trigger.id,
    { pattern: trigger.cronExpression, tz: trigger.timezone },
    {
      name: 'schedule',
      data: { scheduledTriggerId: trigger.id } satisfies TriggerJob,
      opts: { removeOnComplete: { count: 1_000 }, removeOnFail: { count: 1_000 } },
    },
  ] as const;
}

/**
 * `executions.dedupe_key` of a scheduled run: one execution per trigger and occurrence, even
 * when an occurrence is delivered twice (a retried job, a scheduler re-created by reconciliation).
 */
export function scheduleDedupeKey(scheduledTriggerId: string, scheduledAt: Date): string {
  return `sch:${scheduledTriggerId}:${scheduledAt.getTime()}`;
}

/** C6: the worker checks a credential (SMTP connect and sign-in). Short-lived, never retried. */
export interface CredentialTestJob {
  credentialId: string;
  workspaceId: string;
}

export interface CredentialTestResult {
  ok: boolean;
  message: string;
}

/** The API waits this long for the worker's answer. */
export const CREDENTIAL_TEST_TIMEOUT_MS = 10_000;
