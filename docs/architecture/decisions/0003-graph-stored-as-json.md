# ADR-0003: Workflow Graphs Stored as Validated JSON Documents

- Status: Accepted
- Date: 2026-12-11

## Context

A workflow graph (nodes, edges, node configuration, canvas positions) is always loaded, saved and versioned as a whole. Storing it in normalized node and edge tables as well as in version snapshots would create two sources of truth that can drift apart.

## Decision

- The draft graph is a JSON column on `Workflow`; each published version is an immutable JSON snapshot on `WorkflowVersion`.
- The JSON shape is defined by a shared Zod schema and validated on every save and publish.
- Executions reference the exact version (or a stored draft snapshot for test runs) they ran.
- Data that must be queried (webhook endpoints, schedule triggers) is extracted into normal tables when a version is published.

## Consequences

- Saving and versioning are simple, atomic writes.
- Execution history stays accurate after later edits.
- Searching inside graphs (for example "which workflows use the HTTP node") needs JSON functions or a derived column; this is not a core requirement.
- Graph schema changes need a versioned format and a migration path for stored documents.
