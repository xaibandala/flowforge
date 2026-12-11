# ADR-0001: Modular Monolith with Separate API and Worker Processes

- Status: Accepted
- Date: 2026-12-11

## Context

FlowForge has request-handling work (auth, CRUD, webhooks) and long-running background work (workflow executions). It is built by one developer and deployed to a single VPS.

## Decision

Use one codebase and one MySQL database, organized as a pnpm monorepo with clear module boundaries. Deploy it as two backend processes, `api` and `worker`, plus the static `web` app. Shared logic lives in workspace packages.

## Consequences

- Workflow load cannot slow down or crash the API, and workers scale independently.
- No network calls between services, no distributed transactions, one deployment pipeline.
- Module boundaries are enforced by package structure and code review, not by network separation.
- Splitting into services later is possible along the existing package boundaries if a real need appears.
