# ADR-0002: MySQL Is the Source of Truth for Execution State

- Status: Accepted
- Date: 2026-12-11

## Context

BullMQ delivers jobs at least once. A worker crash or a stalled job causes redelivery, and delayed jobs can be lost if Redis data is lost. If the queue held execution state, nodes with side effects (Send Email, HTTP POST) could run twice and waiting executions could disappear.

## Decision

- All execution and node state is stored in MySQL. Queue jobs carry only IDs.
- Job IDs are derived from execution IDs so the same execution is not queued twice.
- Workers claim executions and node executions with conditional updates (`WHERE status = expected`). A node that already succeeded is never run again; its saved output is reused.
- A periodic reconciliation task re-queues executions that are `QUEUED`, `WAITING` past `resumeAt`, or stuck `RUNNING` with no active job.

## Consequences

- Executions survive worker crashes and Redis data loss.
- Extra database writes per node, which is acceptable at this scale.
- A node interrupted mid-call may have partly happened; this is documented and the HTTP node can send an idempotency key.
