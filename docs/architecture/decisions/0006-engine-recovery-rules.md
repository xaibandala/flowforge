# ADR-0006: Engine Recovery Rules for Crashes and Retries

- Status: Accepted
- Date: 2026-12-17
- Amends: docs/engine/execution-engine.md §5.2 and §5.9

## Context

Building the engine in Phase 6 showed two gaps in the planned rules.

1. **A node left `RUNNING` by a crash.** The plan claimed nodes only from `PENDING` or `WAITING`. A worker that crashes after claiming a node but before saving its result leaves the node `RUNNING`. On redelivery the claim would fail, the node would be passed over, and every node after it would be skipped. The execution would end as `SUCCESS` without that node ever finishing.
2. **Retrying a failed execution.** The plan copied `SUCCESS` **and `SKIPPED`** nodes into the retry. When a node fails with `onError: "fail"`, every node after it is marked `SKIPPED`. Copying those would skip them again, so the retry would stop at the same place and never run the rest of the workflow.

## Decision

1. The run loop claims a node from `PENDING`, `WAITING` **or `RUNNING`**. A node is `RUNNING` only while one worker holds the execution (the execution claim is atomic), so on a new claim a `RUNNING` node is always left over from a crash. It runs again and its `attempt` keeps counting.
2. A retry copies **only `SUCCESS`** nodes. Every other node starts `PENDING`. The run loop then recomputes skips from the copied outputs: nodes on branches that were not taken are skipped again, and nodes skipped only because of the failure now run.
3. The engine saves a node as `RUNNING`, with its attempt number, before each attempt. Its `node:updated` event is published after that save, so the rule "events after the state is saved" (§6) holds for `RUNNING` too.

## Consequences

- No node that reached `SUCCESS` runs twice. This is tested after every node of a chain.
- A node whose result was not saved before a crash can run twice (at-least-once). Executors with side effects should be safe to repeat where possible. The Phase 7 HTTP node documents this.
- One extra write per node attempt.
