# ADR-0005: ES Modules Everywhere, NestJS 12 and Vitest

- Status: Accepted
- Date: 2026-12-12
- Supersedes: the "Jest" choice in development.md §2 and the dual ESM/CJS build in monorepo-structure.md

## Context

The plan used Jest as the single test runner and built shared packages twice (ESM for Vite, CommonJS for NestJS and Jest), because NestJS 11 and Jest are CommonJS-first (risk R16).

When Phase 1 started, the current releases had changed:

- **NestJS 12** is published as ES modules only (`"type": "module"`).
- **Jest 30** still supports ES modules only through Node's experimental VM modules flag, with known problems in module mocking.
- **TypeScript 7** (the native compiler) no longer exposes the JavaScript compiler API that typescript-eslint, tsup and the Nest CLI use.

## Decision

- Every package and app is an ES module (`"type": "module"`). Shared packages are built once, as ESM, with `tsup`.
- Backend: **NestJS 12**, compiled with the Nest CLI's SWC builder (ES module output, decorator metadata on).
- Test runner: **Vitest** for all packages and apps. NestJS tests use `unplugin-swc` so dependency injection metadata is present. Supertest and Playwright stay as planned.
- **TypeScript 6.0** (the last release with the JavaScript compiler API) until the tooling supports TypeScript 7.
- **Prisma 7** with the MariaDB driver adapter for MySQL.

Chosen by the project owner on 2026-12-12 from three options (NestJS 12 + Vitest, NestJS 11 + Jest, NestJS 12 + experimental Jest ESM).

## Consequences

- One module system and one build per package; risk R16 is resolved rather than worked around.
- Vitest shares configuration and transforms with Vite, so frontend and backend tests use the same runner. Its API is Jest-compatible (`describe`, `it`, `expect`, `vi` instead of `jest`).
- Relative imports in TypeScript source must include the `.js` extension (Node ES module resolution).
- `@typescript-eslint/consistent-type-imports` is turned off in the NestJS apps, because an injected class imported with `import type` would lose its runtime metadata.
- Moving to TypeScript 7 is a later, separate decision once typescript-eslint, tsup and the Nest CLI support it.
