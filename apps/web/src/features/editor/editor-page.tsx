import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { builtInNodeTypes } from '@flowforge/nodes';
import { hasPermission, type NodeExecutionStatusName } from '@flowforge/shared-types';
import { actionClass, controlClass } from '@/components/common/forms';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import type { Workflow } from '@/features/workflows/types';
import { ApiRequestError, api } from '@/lib/api';
import { autoLayout } from './auto-layout';
import { ConfigPanel } from './config-panel';
import { CredentialPicker } from './credential-picker';
import { RunPanel } from './run-panel';
import { WebhookPanel } from './webhook-panel';
import { useEditorStore } from './editor-store';
import { WorkflowCanvas } from './workflow-canvas';
import { IssuesPanel } from './validation/issues-panel';
import { issuesFor, useGraphValidation } from './validation/use-validation';

export function EditorPage() {
  const { workflowId } = useParams();
  const { workspace } = useWorkspace();
  const queries = useQueryClient();
  const base = `/workspaces/${workspace?.id}/workflows/${workflowId}`;
  const key = `${workspace?.id}/${workflowId}`;
  const loaded = useRef('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState<number | null>(null);
  const [runStatuses, setRunStatuses] = useState<Record<string, NodeExecutionStatusName>>();
  const graph = useEditorStore((state) => state.graph);
  const name = useEditorStore((state) => state.name);
  const revision = useEditorStore((state) => state.draftRevision);
  const validation = useGraphValidation();
  const errorCount = validation.issues.filter((issue) => issue.severity === 'error').length;
  const dirty = useEditorStore((state) => state.dirty);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const past = useEditorStore((state) => state.past);
  const future = useEditorStore((state) => state.future);
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const canPublish = !!workspace && hasPermission(workspace.role, 'workflows.publish');
  const canRun = !!workspace && hasPermission(workspace.role, 'executions.run');
  const workflow = useQuery({
    queryKey: ['workflow', workspace?.id, workflowId],
    queryFn: () => api<{ data: Workflow }>(base),
    enabled: !!workspace && !!workflowId,
  });
  const item = workflow.data?.data;
  const readOnly = !canWrite || item?.status === 'ARCHIVED';
  const blocker = useBlocker(dirty);

  useEffect(() => {
    if (item && loaded.current !== key) {
      useEditorStore.getState().load(item.draftGraph, item.name, item.draftRevision);
      loaded.current = key;
    }
  }, [item, key]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!useEditorStore.getState().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !readOnly) {
        event.preventDefault();
        if (event.shiftKey) useEditorStore.getState().redo();
        else useEditorStore.getState().undo();
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        const selected = useEditorStore.getState().selectedNodeId;
        if (selected) {
          event.preventDefault();
          useEditorStore.getState().deleteNode(selected);
        }
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [readOnly]);

  async function refresh() {
    await Promise.all([
      queries.invalidateQueries({ queryKey: ['workflow', workspace?.id, workflowId] }),
      queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] }),
      queries.invalidateQueries({ queryKey: ['webhooks', workspace?.id, workflowId] }),
    ]);
  }
  function report(error: unknown) {
    if (error instanceof ApiRequestError && error.code === 'WORKFLOW_REVISION_CONFLICT') {
      const details = error.details as { currentRevision?: number } | undefined;
      setConflict(details?.currentRevision ?? 0);
      return;
    }
    setNotice(error instanceof Error ? error.message : 'The request failed.');
  }
  async function save(
    expectedRevision = useEditorStore.getState().draftRevision,
  ): Promise<Workflow | null> {
    if (busy || readOnly) return null;
    const trimmedName = useEditorStore.getState().name.trim();
    if (!trimmedName || trimmedName.length > 150) {
      setNotice('Enter a workflow name between 1 and 150 characters.');
      return null;
    }
    useEditorStore.getState().setName(trimmedName);
    const snapshot = useEditorStore.getState();
    setBusy(true);
    setNotice('');
    try {
      const result = await api<{ data: Workflow }>(base, {
        method: 'PATCH',
        body: { expectedRevision, name: snapshot.name, graph: snapshot.graph },
      });
      useEditorStore.getState().markSaved(snapshot.graph, snapshot.name, result.data.draftRevision);
      setConflict(null);
      setNotice('Draft saved.');
      await refresh();
      return result.data;
    } catch (error) {
      report(error);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (busy || readOnly || !canPublish) return;
    let current = item;
    if (useEditorStore.getState().dirty) current = (await save()) ?? undefined;
    if (!current) return;
    setBusy(true);
    setNotice('');
    try {
      await api(base + '/publish', {
        method: 'POST',
        body: { expectedRevision: current.draftRevision },
      });
      setNotice('Version published.');
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  /** F9/F10: turns the published version's triggers on or off. */
  async function setActive(active: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await api(base + (active ? '/activate' : '/deactivate'), { method: 'POST' });
      setNotice(active ? 'Workflow activated: its triggers are on.' : 'Workflow deactivated.');
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function reloadLatest() {
    setBusy(true);
    try {
      const latest = await api<{ data: Workflow }>(base);
      useEditorStore
        .getState()
        .load(latest.data.draftGraph, latest.data.name, latest.data.draftRevision);
      queries.setQueryData(['workflow', workspace?.id, workflowId], latest);
      setConflict(null);
      setNotice('Latest draft loaded.');
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  /** A test run uses the draft as saved: save pending changes first. */
  async function prepareDraft(): Promise<number | null> {
    if (!useEditorStore.getState().dirty) return useEditorStore.getState().draftRevision;
    const saved = await save();
    return saved?.draftRevision ?? null;
  }
  const selected = graph.nodes.find((node) => node.id === selectedNodeId);

  return (
    <div className="space-y-4">
      <Link to={`/workflows/${workflowId}`} className="text-sm underline">
        Back to workflow
      </Link>
      {workflow.isPending && <p role="status">Loading editor...</p>}
      {workflow.error && (
        <p role="alert" className="text-destructive">
          {workflow.error.message}
        </p>
      )}
      {item && (
        <>
          <header className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1 space-y-1">
              <label htmlFor="editor-workflow-name" className="block text-sm font-medium">
                Workflow name
              </label>
              <input
                id="editor-workflow-name"
                className={controlClass}
                value={name}
                maxLength={150}
                disabled={readOnly}
                onChange={(event) => useEditorStore.getState().setName(event.target.value)}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              Revision {revision}
              {dirty ? ' · Unsaved changes' : ''}
            </p>
            {!readOnly && (
              <>
                <button
                  type="button"
                  className="min-h-12 rounded border px-3 disabled:opacity-50"
                  disabled={!past.length || busy}
                  onClick={() => useEditorStore.getState().undo()}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="min-h-12 rounded border px-3 disabled:opacity-50"
                  disabled={!future.length || busy}
                  onClick={() => useEditorStore.getState().redo()}
                >
                  Redo
                </button>
                <button
                  type="button"
                  className="min-h-12 rounded border px-3 disabled:opacity-50"
                  disabled={!graph.nodes.length || busy}
                  onClick={() => useEditorStore.getState().setPositions(autoLayout(graph))}
                >
                  Auto layout
                </button>
                <button
                  type="button"
                  className={actionClass}
                  disabled={!dirty || busy}
                  onClick={() => void save()}
                >
                  {busy ? 'Working...' : 'Save draft'}
                </button>
                {canPublish && (
                  <button
                    type="button"
                    className="min-h-12 rounded border px-3 disabled:opacity-50"
                    disabled={busy || errorCount > 0}
                    aria-describedby={errorCount ? 'publish-blocked' : undefined}
                    onClick={() => void publish()}
                  >
                    Publish
                  </button>
                )}
                {canPublish && item.publishedVersion && (
                  <button
                    type="button"
                    className="min-h-12 rounded border px-3 disabled:opacity-50"
                    disabled={busy}
                    aria-pressed={item.status === 'ACTIVE'}
                    onClick={() => void setActive(item.status !== 'ACTIVE')}
                  >
                    {item.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </button>
                )}
              </>
            )}
          </header>
          <p role="status" className="min-h-5 text-sm">
            {notice}
          </p>
          {canPublish && !readOnly && errorCount > 0 && (
            <p id="publish-blocked" className="text-sm text-muted-foreground">
              Fix {errorCount} {errorCount === 1 ? 'error' : 'errors'} below to publish.
            </p>
          )}
          {workspace && workflowId && (
            <RunPanel
              workspaceId={workspace.id}
              workflowId={workflowId}
              published={!!item.publishedVersion}
              canRun={canRun && item.status !== 'ARCHIVED'}
              prepareDraft={prepareDraft}
              onStatuses={setRunStatuses}
            />
          )}
          {workspace && workflowId && item.publishedVersion && (
            <WebhookPanel
              workspaceId={workspace.id}
              workflowId={workflowId}
              canManage={canPublish}
            />
          )}
          <div className="grid gap-4 xl:grid-cols-[12rem_minmax(0,1fr)_20rem]">
            <aside aria-label="Node palette" className="space-y-4 rounded-lg border bg-card p-3">
              <h2 className="font-semibold">Nodes</h2>
              {(['trigger', 'action', 'logic', 'utility'] as const).map((category) => (
                <section key={category} className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {category}
                  </h3>
                  {builtInNodeTypes
                    .filter((definition) => definition.category === category)
                    .map((definition) => (
                      <button
                        key={definition.type}
                        type="button"
                        draggable={!readOnly}
                        disabled={readOnly}
                        title={definition.description}
                        className="block min-h-11 w-full rounded border px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50"
                        onDragStart={(event) =>
                          event.dataTransfer.setData('application/flowforge-node', definition.type)
                        }
                        onClick={() =>
                          useEditorStore.getState().addNode(definition.type, {
                            x: 100 + graph.nodes.length * 35,
                            y: 100 + graph.nodes.length * 35,
                          })
                        }
                      >
                        {definition.displayName}
                      </button>
                    ))}
                </section>
              ))}
            </aside>
            <WorkflowCanvas
              readOnly={readOnly}
              issues={validation.issues}
              runStatuses={runStatuses}
            />
            {selected && !readOnly ? (
              <div className="space-y-4">
                <ConfigPanel
                  key={`${selected.id}:${selected.name}:${JSON.stringify(selected.config)}`}
                  node={selected}
                  issues={issuesFor(validation.issues, { nodeId: selected.id })}
                  onRename={(value) => useEditorStore.getState().renameNode(selected.id, value)}
                  onConfig={(value) => useEditorStore.getState().updateConfig(selected.id, value)}
                  onDelete={() => useEditorStore.getState().deleteNode(selected.id)}
                />
                {workspace && (
                  <CredentialPicker
                    workspaceId={workspace.id}
                    node={selected}
                    onChange={(slot, credentialId) =>
                      useEditorStore.getState().setCredential(selected.id, slot, credentialId)
                    }
                  />
                )}
              </div>
            ) : (
              <aside className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
                {selected ? `Selected: ${selected.name}` : 'Select a node to configure it.'}
              </aside>
            )}
          </div>
          <IssuesPanel issues={validation.issues} graph={graph} />
        </>
      )}
      {blocker.state === 'blocked' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Unsaved changes"
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
        >
          <div className="max-w-md space-y-4 rounded-lg bg-card p-6 text-card-foreground">
            <h2 className="text-lg font-semibold">Unsaved changes</h2>
            <p>Leave this page and discard changes to the draft?</p>
            <div className="flex gap-3">
              <button type="button" className={actionClass} onClick={() => blocker.reset()}>
                Keep editing
              </button>
              <button
                type="button"
                className="min-h-12 rounded border px-3"
                onClick={() => blocker.proceed()}
              >
                Discard and leave
              </button>
            </div>
          </div>
        </div>
      )}
      {conflict !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Revision conflict"
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
        >
          <div className="max-w-md space-y-4 rounded-lg bg-card p-6 text-card-foreground">
            <h2 className="text-lg font-semibold">Draft changed elsewhere</h2>
            <p>
              The server is at revision {conflict}. Reload its latest draft or overwrite it with
              your current changes.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className={actionClass}
                disabled={busy}
                onClick={() => void reloadLatest()}
              >
                Load latest
              </button>
              <button
                type="button"
                className="min-h-12 rounded border px-3"
                disabled={busy || conflict < 1}
                onClick={() => void save(conflict)}
              >
                Overwrite with my draft
              </button>
              <button
                type="button"
                className="min-h-12 rounded border px-3"
                onClick={() => setConflict(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
