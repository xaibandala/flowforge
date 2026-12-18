# Schedules

A **Schedule Trigger** node starts a workflow on a cron schedule. This page covers setup, the cron format, and how FlowForge makes sure each occurrence runs exactly once.

## Setting up

1. Add a **Schedule Trigger** node. Enter a cron expression and an IANA time zone, such as `Asia/Manila` or `UTC`. The config panel suggests time zones and shows the **next 5 runs**, in the schedule's time zone and in yours.
2. **Publish**, then **Activate**. The schedule runs only while the workflow is active.
3. Publishing a new version updates the schedule straight away; **Deactivate** or archiving stops it. Runs already in progress finish.

## Cron format

Five fields: `minute hour day-of-month month day-of-week`.

| Expression     | Runs                                |
| -------------- | ----------------------------------- |
| `* * * * *`    | Every minute                        |
| `*/15 * * * *` | Every 15 minutes                    |
| `0 9 * * *`    | 09:00 every day                     |
| `30 8 * * 1-5` | 08:30 Monday to Friday              |
| `0 0 1 * *`    | Midnight on the first of each month |

Supported: `*`, numbers, ranges (`1-5`), lists (`1,15`), steps (`*/10`, `0-30/5`), and names for months (`JAN`) and weekdays (`MON`). Day of week 0 and 7 are both Sunday. Six-field (seconds) expressions are refused: runs are at least one minute apart (R9). Invalid expressions and unknown time zones are warnings while you edit, and errors at publish.

**Time zones and daylight saving.** Times are read in the schedule's own time zone. In a zone with daylight saving, `0 9 * * *` stays at 09:00 local time, so its UTC time moves by an hour twice a year; the preview shows this. A time skipped when clocks go forward does not run that day.

## Each run

The run starts with the Schedule Trigger's output:

```json
{
  "scheduledFor": "2026-03-08T01:00:00.000Z",
  "firedAt": "2026-03-08T01:00:00.412Z",
  "cron": "0 9 * * *",
  "timezone": "Asia/Manila"
}
```

Scheduled runs have mode `SCHEDULE` and the lowest queue priority, after manual runs and webhooks.

## How it never fires twice (R12)

- **One row per node.** Publishing syncs `scheduled_triggers` (one row per Schedule Trigger node) in the same transaction as the new version.
- **One scheduler per row.** After the commit, the API registers a BullMQ job scheduler on the `triggers` queue whose ID is the row's ID. Every API and worker instance writes the same ID, so registering again updates the scheduler instead of adding one.
- **One job per occurrence.** BullMQ names each occurrence's job `repeat:{schedulerId}:{time}`, so with several workers only one takes it.
- **One execution per occurrence.** The worker creates the execution with `dedupe_key = sch:{triggerId}:{time}`, which is unique per workflow. An occurrence delivered twice (a retried job, a scheduler re-created by reconciliation) finds the key taken and starts nothing.
- **Late deactivation.** An occurrence that arrives after the workflow was deactivated is dropped, and its scheduler removed.

## Reconciliation

MySQL is the source of truth; Redis can be rebuilt (ADR-0002). Each worker reconciles at startup and every minute after (through a scheduler of its own on the `triggers` queue):

- An active schedule whose scheduler is missing, or has a different cron or time zone, is registered again.
- A scheduler with no active schedule behind it is removed.

So if the API cannot reach Redis right after a publish, or someone deletes a scheduler from Redis by hand, the schedule is back within a minute.

## Code and tests

- API: `apps/api/src/modules/schedules` (row sync and scheduler registration), wired into publish, activate, deactivate and archive in `workflows.service.ts`.
- Worker: `apps/worker/src/schedules` (`ScheduleService.fire` and `reconcile`, `ScheduleProcessor`).
- Shared: `scheduleJobScheduler` and `scheduleDedupeKey` in `packages/server-common/src/queues.ts`; `cronError` and `nextCronRuns` in `packages/workflow-core/src/validation/cron.ts`.
- Tests:
  - `packages/workflow-core/test/cron.test.ts`: preview, time zones, daylight saving.
  - `apps/web/src/features/editor/cron-preview.test.tsx`.
  - `apps/api/test/schedules.integration.test.ts`: publish, activate, republish, deactivate, archive mirrored into BullMQ.
  - `apps/worker/test/schedules.integration.test.ts`: two workers, one execution per occurrence, a scheduler deleted by hand restored, cron changes followed, orphans removed.
