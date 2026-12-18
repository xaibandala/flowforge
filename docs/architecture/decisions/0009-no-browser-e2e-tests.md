# ADR-0009: No Browser End-to-end Suite

- Status: Accepted
- Date: 2026-12-18
- Amends: docs/development/roadmap.md, Phase 14 (Playwright suite and nightly e2e runs)

## Context

The roadmap planned a Playwright suite for the user flows in development.md §11. The repository owner decided against browser and computer testing for this project: tests should be regression tests at the unit, component and integration levels, added where they are needed.

## Decision

- No Playwright suite, no screenshots from automated browsers, no nightly e2e job.
- User flows are covered in two halves: React component tests (jsdom, mocked API and sockets) check what each page sends and shows; API and worker integration tests check the same flows end to end on the server against real MySQL and Redis.
- Coverage gates in CI keep both halves from eroding (backend 80 %, web 60 %, engine 90 %).

## Consequences

- Faster, more stable CI without browser infrastructure.
- Not caught automatically: problems only visible in a real browser, such as layout, focus order across pages, or the wiring between a page and a live API. These need a manual check before a release.
