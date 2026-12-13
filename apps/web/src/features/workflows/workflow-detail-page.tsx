import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission, type OffsetPage } from '@flowforge/shared-types';
import { ActionForm, Field, actionClass } from '@/components/common/forms';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import type { Tag, Version, Workflow } from './types';

export function WorkflowDetailPage() {
  const { workflowId } = useParams();
  const { workspace } = useWorkspace();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const base = '/workspaces/' + workspace?.id + '/workflows/' + workflowId;
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const canPublish = !!workspace && hasPermission(workspace.role, 'workflows.publish');
  const tags = useQuery({
    queryKey: ['tags', workspace?.id],
    queryFn: () => api<{ data: Tag[] }>('/workspaces/' + workspace?.id + '/tags'),
    enabled: !!workspace,
  });
  const workflow = useQuery({
    queryKey: ['workflow', workspace?.id, workflowId],
    queryFn: () => api<{ data: Workflow }>(base),
    enabled: !!workspace && !!workflowId,
  });
  const versions = useQuery({
    queryKey: ['workflow-versions', workspace?.id, workflowId],
    queryFn: () => api<OffsetPage<Version>>(base + '/versions'),
    enabled: !!workspace && !!workflowId,
  });
  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['workflow', workspace?.id, workflowId] });
    await queries.invalidateQueries({ queryKey: ['workflow-versions', workspace?.id, workflowId] });
    await queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] });
  }
  async function act(operation: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await operation();
      await refresh();
      setNotice(success);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  }
  const item = workflow.data?.data;
  return (
    <div className="space-y-6">
      <Link to="/workflows" className="text-sm underline">
        ← Back to workflows
      </Link>
      {workflow.isPending && <p role="status">Loading workflow...</p>}
      {workflow.error && (
        <p role="alert" className="text-destructive">
          {workflow.error.message}
        </p>
      )}
      {item && (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{item.name}</h1>
            <p className="text-sm text-muted-foreground">
              {item.status} · Draft revision {item.draftRevision}
              {item.publishedVersion ? ` · Published v${item.publishedVersion.versionNumber}` : ''}
            </p>
          </div>
          <p role="status" className="text-sm">
            {notice}
          </p>
          <div className="grid gap-6 xl:grid-cols-2">
            {canWrite && tags.isPending && <p role="status">Loading tags...</p>}
            {canWrite && tags.error && (
              <p role="alert" className="text-destructive">
                {tags.error.message}
              </p>
            )}
            {canWrite && item.status !== 'ARCHIVED' && tags.isSuccess && (
              <ActionForm
                key={item.draftRevision}
                title="Workflow details"
                action={'/api/v1' + base}
                submitLabel="Save details"
                onSubmit={async (data) => {
                  await api(base, {
                    method: 'PATCH',
                    body: {
                      expectedRevision: item.draftRevision,
                      name: data.get('name'),
                      description: data.get('description') || null,
                      tagIds: data.getAll('tagIds'),
                    },
                  });
                  await refresh();
                }}
              >
                <Field
                  label="Workflow name"
                  name="name"
                  defaultValue={item.name}
                  required
                  maxLength={150}
                />
                <Field
                  label="Description"
                  name="description"
                  defaultValue={item.description ?? ''}
                  maxLength={1000}
                />
                {!!tags.data?.data.length && (
                  <fieldset className="space-y-2">
                    <legend className="font-medium">Tags</legend>
                    <div className="flex flex-wrap gap-3">
                      {tags.data.data.map((tag) => (
                        <label key={tag.id} className="inline-flex min-h-12 items-center gap-2">
                          <input
                            type="checkbox"
                            name="tagIds"
                            value={tag.id}
                            defaultChecked={item.tags.some((assigned) => assigned.id === tag.id)}
                            className="size-5 accent-primary"
                          />
                          {tag.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </ActionForm>
            )}
            <section
              aria-labelledby="actions-heading"
              className="space-y-4 rounded-lg border bg-card p-5"
            >
              <h2 id="actions-heading" className="text-lg font-semibold">
                Actions
              </h2>
              {canPublish && item.status !== 'ARCHIVED' && (
                <button
                  type="button"
                  className={actionClass}
                  disabled={busy || !item.hasUnpublishedChanges}
                  onClick={() =>
                    void act(
                      () =>
                        api(base + '/publish', {
                          method: 'POST',
                          body: { expectedRevision: item.draftRevision },
                        }),
                      'Version published.',
                    )
                  }
                >
                  Publish draft
                </button>
              )}
              {canPublish && (
                <button
                  type="button"
                  className="min-h-12 rounded border px-4 disabled:opacity-50"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () =>
                        api(base + (item.status === 'ARCHIVED' ? '/restore' : '/archive'), {
                          method: 'POST',
                        }),
                      item.status === 'ARCHIVED' ? 'Workflow restored.' : 'Workflow archived.',
                    )
                  }
                >
                  {item.status === 'ARCHIVED' ? 'Restore workflow' : 'Archive workflow'}
                </button>
              )}
              {canWrite && item.status !== 'ACTIVE' && (
                <button
                  type="button"
                  className="min-h-12 rounded border border-destructive px-4 text-destructive disabled:opacity-50"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Permanently delete ${item.name} and all its versions?`))
                      return;
                    void act(async () => {
                      await api(base, { method: 'DELETE' });
                      void navigate('/workflows');
                    }, 'Workflow deleted.');
                  }}
                >
                  Delete workflow
                </button>
              )}
            </section>
          </div>
          <section aria-labelledby="versions-heading" className="space-y-3">
            <h2 id="versions-heading" className="text-lg font-semibold">
              Version history
            </h2>
            {versions.isPending && <p role="status">Loading versions...</p>}
            {versions.error && (
              <p role="alert" className="text-destructive">
                {versions.error.message}
              </p>
            )}
            {versions.data?.data.length === 0 && <p>No published versions yet.</p>}
            <ol className="space-y-2">
              {versions.data?.data.map((version) => (
                <li
                  key={version.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded border bg-card p-3"
                >
                  <span>
                    Version {version.versionNumber}
                    {version.isCurrent ? ' · Current' : ''} ·{' '}
                    {new Date(version.createdAt).toLocaleString()}
                    {version.changeNote ? ` · ${version.changeNote}` : ''}
                  </span>
                  {canWrite && item.status !== 'ARCHIVED' && (
                    <button
                      type="button"
                      className="min-h-12 underline disabled:opacity-50"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          () =>
                            api(base + '/versions/' + version.id + '/restore', {
                              method: 'POST',
                              body: { expectedRevision: item.draftRevision },
                            }),
                          `Version ${version.versionNumber} copied to draft.`,
                        )
                      }
                    >
                      Copy to draft
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
