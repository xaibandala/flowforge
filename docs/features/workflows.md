# Workflows (Phase 3)

Each workflow belongs to one workspace. Its mutable draft graph has a `draftRevision` that clients send as `expectedRevision` when saving, publishing, or restoring a version. A stale revision returns `409 WORKFLOW_REVISION_CONFLICT` with `details.currentRevision`.

Publishing copies the draft graph into an immutable numbered version. A new workflow starts as `DRAFT`; its first publish changes it to `INACTIVE`. Restoring a version copies its graph back into the draft and increments the revision. Archiving hides the workflow from the default list. An archived workflow must be restored before editing or publishing. Active workflows cannot be deleted directly.

Workspace roles are enforced by the global access guard. Viewers can list and read workflows, while write and publish routes require their respective permissions. Tags are workspace scoped and deleting one removes its workflow associations.

The web app provides a filtered, paginated workflow list, a create dialog with tag selection, duplicate, draft metadata and tag editing, publish, archive and restore, delete, tag creation and editing, and a paginated version history drawer with graph details and copy-to-draft. The visual graph editor and full publish-time validation arrive in later phases.

Run the MySQL and Redis endpoint regression with `corepack pnpm test:integration`. It covers creation, filtering, permissions, stale revisions, publishing, version restore, archive, and delete.
