# ADR-0004: Framework-Free Execution Engine Using Ports and Adapters

- Status: Accepted
- Date: 2026-12-11

## Context

The execution engine is the most complex and most important part of FlowForge. It must be tested thoroughly, used by the worker, and parts of it (graph validation, expression checking) must be used by the API.

## Decision

- `packages/workflow-core` is plain TypeScript with no dependency on NestJS, Prisma, Redis or Node.js network APIs.
- The engine depends on interfaces (`ExecutionStore`, `EventPublisher`, `NodeRegistry`, `Clock`) implemented by the worker.
- Node executors receive capabilities (`http`, `mail`, `credentials`) through a `NodeContext` instead of importing infrastructure themselves.

## Consequences

- The engine is unit-tested with in-memory adapters and fixture workflows, quickly and without Docker.
- Security-sensitive capabilities (SSRF-safe HTTP, credential decryption) are implemented once in the worker and cannot be bypassed by a node.
- A small amount of interface and adapter code is needed.
