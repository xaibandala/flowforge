import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OffsetPage, WorkflowGraph } from '@flowforge/shared-types';
import { api } from '@/lib/api';
import type { Version } from './types';

interface VersionDetail extends Version {
  graph: WorkflowGraph;
}

export function VersionHistoryDrawer({
  base,
  workspaceId,
  workflowId,
  canWrite,
  archived,
  expectedRevision,
  onRestored,
}: {
  base: string;
  workspaceId: string;
  workflowId: string;
  canWrite: boolean;
  archived: boolean;
  expectedRevision: number;
  onRestored: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const versions = useQuery({
    queryKey: ['workflow-versions', workspaceId, workflowId, page],
    queryFn: () => api<OffsetPage<Version>>(base + '/versions?page=' + page),
    enabled: open,
  });
  const selected = useQuery({
    queryKey: ['workflow-version', workspaceId, workflowId, selectedId],
    queryFn: () => api<{ data: VersionDetail }>(base + '/versions/' + selectedId),
    enabled: open && !!selectedId,
  });

  function openDrawer() {
    setMessage('');
    dialog.current?.showModal();
    setOpen(true);
  }

  async function restore(version: Version) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await api(base + '/versions/' + version.id + '/restore', {
        method: 'POST',
        body: { expectedRevision },
      });
      await onRestored();
      setMessage(`Version ${version.versionNumber} copied to the draft.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not restore this version.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-controls={headingId + '-panel'}
        aria-expanded={open}
        className="min-h-12 rounded border px-4"
        onClick={openDrawer}
      >
        Version history
      </button>
      <dialog
        id={headingId + '-panel'}
        ref={dialog}
        aria-labelledby={headingId}
        onClose={() => {
          setOpen(false);
          setSelectedId(null);
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom
          )
            event.currentTarget.close();
        }}
        className="version-history-drawer bg-card p-5 text-card-foreground shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <h1 id={headingId} className="text-xl font-semibold">
            Version history
          </h1>
          <button
            type="button"
            autoFocus
            className="min-h-12 rounded border px-3"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Published versions, newest first.</p>
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
        {versions.isPending && <p role="status">Loading versions...</p>}
        {versions.error && (
          <p role="alert" className="text-destructive">
            {versions.error.message}
          </p>
        )}
        {versions.data?.data.length === 0 && <p className="mt-4">No published versions yet.</p>}
        <ol className="mt-4 space-y-3">
          {versions.data?.data.map((version) => (
            <li key={version.id} className="rounded-lg border p-3">
              <p className="font-medium">
                Version {version.versionNumber}
                {version.isCurrent ? ' · Current' : ''}
              </p>
              <p className="text-sm text-muted-foreground">
                {new Date(version.createdAt).toLocaleString()}
              </p>
              {version.changeNote && <p className="mt-1 text-sm">{version.changeNote}</p>}
              <div className="mt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  className="min-h-12 underline"
                  aria-expanded={selectedId === version.id}
                  onClick={() => setSelectedId(selectedId === version.id ? null : version.id)}
                >
                  {selectedId === version.id ? 'Hide details' : 'View details'}
                </button>
                {canWrite && !archived && (
                  <button
                    type="button"
                    disabled={busy}
                    className="min-h-12 underline disabled:opacity-50"
                    onClick={() => void restore(version)}
                  >
                    Copy to draft
                  </button>
                )}
              </div>
              {selectedId === version.id && (
                <div className="mt-2 rounded bg-muted p-3 text-sm">
                  {selected.isPending && <p role="status">Loading version details...</p>}
                  {selected.error && (
                    <p role="alert" className="text-destructive">
                      {selected.error.message}
                    </p>
                  )}
                  {selected.data && (
                    <p>
                      Graph schema {selected.data.data.graph.schemaVersion} ·{' '}
                      {selected.data.data.graph.nodes.length} nodes ·{' '}
                      {selected.data.data.graph.edges.length} edges
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
        {versions.data && (
          <div className="mt-4 flex items-center gap-3 text-sm">
            <button
              type="button"
              className="min-h-12 rounded border px-3 disabled:opacity-50"
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
                setSelectedId(null);
              }}
            >
              Previous
            </button>
            <span>
              Page {page} of{' '}
              {Math.max(1, Math.ceil(versions.data.meta.total / versions.data.meta.pageSize))}
            </span>
            <button
              type="button"
              className="min-h-12 rounded border px-3 disabled:opacity-50"
              disabled={page * versions.data.meta.pageSize >= versions.data.meta.total}
              onClick={() => {
                setPage(page + 1);
                setSelectedId(null);
              }}
            >
              Next
            </button>
          </div>
        )}
      </dialog>
    </>
  );
}
