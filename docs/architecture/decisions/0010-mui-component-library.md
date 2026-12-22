# ADR-0010: MUI as the Component Library

- Status: Accepted
- Date: 2026-12-22
- Supersedes: the Tailwind CSS and shadcn/ui choice in development.md §4 and roadmap Phase 1

## Context

The web app was built with Tailwind CSS and a few shadcn/ui components. Most controls were plain HTML elements styled with utility classes: native `<select>` lists and `<dialog>` modals looked different in each browser, and every page repeated its own spacing, sizes and states. After the phases were done, the owner asked for a consistent, modern UI built on MUI (Material UI).

## Decision

- The web app uses MUI v9 (`@mui/material`, with Emotion) for every component: layout, forms, selects, dialogs, drawers, tables, chips, alerts and skeletons. Styling is done with the theme and the `sx` prop.
- One theme (`apps/web/src/components/theme/mui-theme.ts`) defines the palette (indigo primary), typography (Inter), shape and compact component defaults, in light and dark variants. The existing ThemeProvider still owns the mode (the `dark` class on `<html>`, set before first paint, and the saved choice), and `MuiProvider` builds the MUI theme from it.
- Tailwind CSS, shadcn/ui, `class-variance-authority`, `clsx`, `tailwind-merge` and `tw-animate-css` are removed. Icons stay on `lucide-react`. React Flow keeps its own stylesheet; its custom nodes are styled with MUI.
- Shared building blocks stay in `components/common` (`Field`, `ActionForm`, `PageHeader`) and `components/ui/skeleton.tsx`, now built on MUI, so pages keep one way of doing forms and loading states.

## Consequences

- Dropdowns, dialogs and drawers look and behave the same in every browser, with MUI's keyboard support and focus handling.
- The main bundle grows (about 380 KB gzip for the entry chunk, which also holds the dashboard charts). Splitting the dashboard out of the entry chunk is the first step if load time matters.
- Tests that used native `<select>` helpers now open the MUI combobox and pick the option; assertions are unchanged. The web test timeout is 15 s because MUI pages render more DOM.
