# Visual Workflow Editor (Phase 4)

The editor lives at `/workflows/:workflowId/edit`. Open it from a workflow's detail page with **Open visual editor**. It edits the workflow's draft graph; publishing still creates an immutable version (see [workflows.md](workflows.md)).

## Layout

- **Node palette** (left): the 13 MVP nodes from `@flowforge/nodes`, grouped by category (trigger, action, logic, utility). Drag a node onto the canvas, or click it to add it.
- **Canvas** (center): React Flow with zoom, pan, controls and a minimap. It follows the light or dark theme.
- **Config panel** (right): the form for the selected node. Fields are generated from the node definition's `fields`, and values are validated with its Zod `configSchema` before they are applied. The panel also renames the node.
- **Toolbar**: workflow name, undo, redo, auto layout, save draft, and publish (shown only to roles with `workflows.publish`). **Run** and **Activate** stay disabled until Phases 8 and 9/10.

## Graph rules enforced in the editor

| Rule                                                                           | Where                                |
| ------------------------------------------------------------------------------ | ------------------------------------ |
| A trigger has no input; connections into it are refused                        | `canConnect` (store and canvas drag) |
| Duplicate edges (same source handle and target handle) are refused             | `canConnect`                         |
| Self-connections and unknown handles are refused                               | `canConnect`                         |
| Node names are unique (case-insensitive) and at most 150 characters            | `renameNode`                         |
| Renaming a node updates `$node["Old name"]` and `$node['Old name']` references | `renameNode`                         |
| Changing IF/Switch outputs drops edges from handles that no longer exist       | `updateConfig`                       |
| At most 200 nodes and 2,000 edges                                              | `addNode`, `canConnect`              |

Full validation (Phase 5) runs on every change with the same code as the API (`validateWorkflowGraph` in `workflow-core`, engine doc §4). Problems appear in a panel under the canvas (click one to center its node), as badges on nodes, as red edges, and under the affected config field. Publish is disabled while errors remain.

## History and shortcuts

Every change goes through one `commit` in the Zustand store (`apps/web/src/features/editor/editor-store.ts`), so undo and redo cover adding, deleting, moving, connecting, config edits, renames, auto layout and the workflow name. The history keeps the last 100 steps.

| Shortcut             | Action               |
| -------------------- | -------------------- |
| Ctrl/Cmd + Z         | Undo                 |
| Ctrl/Cmd + Shift + Z | Redo                 |
| Delete / Backspace   | Delete selected node |

Shortcuts are ignored while typing in a form field.

## Saving

- **Save draft** sends the graph with the current `draftRevision`. If another tab or user saved first, the API returns `409 WORKFLOW_REVISION_CONFLICT` and the editor asks whether to reload the server draft or overwrite it.
- The dirty flag compares the graph with the last saved snapshot, so undoing back to the saved state clears it. Edits made while a save is in flight stay dirty.
- Leaving the page with unsaved changes asks for confirmation, both for in-app navigation (`useBlocker`) and for closing or reloading the tab (`beforeunload`).
- Viewers and archived workflows open read-only.

## Auto layout

**Auto layout** arranges nodes left to right with dagre (`auto-layout.ts`). It is one undo step.

## Tests

Regression tests run with `corepack pnpm --filter @flowforge/web test`:

- `editor-store.test.ts`: more than 50 undo steps, dirty state after save, duplicate and trigger-input refusal, reference renaming, edits during a pending save.
- `config-panel.test.tsx`: the generated form for every node submits valid defaults; invalid JSON is shown next to its field.
- `auto-layout.test.ts`: connected nodes are placed left to right.

Browser end-to-end tests and screenshots were left out on purpose; the project uses unit and component regression tests only.
