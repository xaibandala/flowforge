# ADR-0007: Real-time Events Through a Redis Emitter

- Status: Accepted
- Date: 2026-12-18
- Amends: docs/engine/execution-engine.md §6 (Phase 8 used a Redis pub/sub channel)

## Context

Workers produce every execution event, but browsers connect only to the API. Phase 8 published events on a Redis pub/sub channel that the API re-broadcast. With more than one API instance, each instance would need to subscribe and filter, and room membership would live in one process only.

## Decision

- The API runs the Socket.IO server with `@socket.io/redis-adapter`, so rooms (`workspace:{id}`, `execution:{id}`, `user:{id}`) span API instances.
- The worker sends events with `@socket.io/redis-emitter` to those rooms directly. It runs no socket server and holds no client connections.
- Joining a room repeats the REST permission checks. Removing a member removes their sockets from the workspace's rooms at once.
- Events carry a per-execution `seq`. Clients load the REST snapshot (which includes the last `seq`), then apply only newer events. On reconnect they rejoin and reload.

## Consequences

- Clients see one endpoint, and the API can scale out without code changes.
- Events are hints, not state: a missed event costs a reload, never wrong data (risk R11).
- Emitting is fire-and-forget. The worker emits only after the state is saved, so a reload after any gap is always correct.
