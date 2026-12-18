# Monitoring Executions

Every run is an **execution**. FlowForge records each node's input, output, status, attempts and logs, and shows them live.

## Where to look

- **Editor run panel**: after **Run** or **Test run**, each node on the canvas shows its status as it starts and finishes, and the run panel streams the logs.
- **Executions**: every run of the workspace, newest first, filtered by workflow, status, trigger and date. The list updates live and loads more with **Load more** (cursor pagination).
- **Execution details**: the graph with each node's status; select a node to see its input, output, error and attempts; the run's logs. Failed or cancelled runs can be **retried** (successful nodes are reused, the rest run again on the same version); queued, running or waiting runs can be **cancelled**.
- **Dashboard**: runs per day, success rate, average duration, active workflows, the workflows that fail most, and queue counts, for the last 24 hours, 7 days or 30 days.

## How live updates work

The browser loads the current state over REST, then joins Socket.IO rooms for the workspace or the execution. The worker emits an event after each saved change, and the browser applies only events newer than what it has. After a reconnect it joins again and reloads, so a missed event never leaves a wrong status. See [ADR-0007](../architecture/decisions/0007-realtime-through-redis-emitter.md).

## Limits

- Stored node output is capped at 1 MB; larger output is truncated and marked.
- Finished executions older than `EXECUTION_RETENTION_DAYS` (default 30) are deleted every night with their nodes and logs.
- Secret values from credentials appear as `[REDACTED]`.
