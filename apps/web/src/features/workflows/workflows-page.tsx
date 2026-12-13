import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission, type OffsetPage } from '@flowforge/shared-types';
import { ActionForm, Field, actionClass, controlClass } from '@/components/common/forms';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import type { Tag, WorkflowSummary } from './types';
import { CreateWorkflowDialog } from './create-workflow-dialog';

export function WorkflowsPage() {
  const { workspace } = useWorkspace();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [tagId, setTagId] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const base = '/workspaces/' + workspace?.id;
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const tags = useQuery({
    queryKey: ['tags', workspace?.id],
    queryFn: () => api<{ data: Tag[] }>(base + '/tags'),
    enabled: !!workspace,
  });
  const editingTag = tags.data?.data.find((tag) => tag.id === editingTagId);
  const workflows = useQuery({
    queryKey: ['workflows', workspace?.id, page, search, status, tagId],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), search });
      if (status) params.set('status', status);
      if (tagId) params.set('tagId', tagId);
      return api<OffsetPage<WorkflowSummary>>(base + '/workflows?' + params);
    },
    enabled: !!workspace,
  });
  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] });
    await queries.invalidateQueries({ queryKey: ['tags', workspace?.id] });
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
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="workflows-heading" className="text-2xl font-semibold">
            Workflows
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage drafts and published versions in {workspace?.name}.
          </p>
        </div>
        {canWrite && (
          <CreateWorkflowDialog
            base={base}
            tags={tags.data?.data ?? []}
            onCreated={async (id) => {
              await refresh();
              void navigate('/workflows/' + id);
            }}
          />
        )}
      </div>
      {canWrite && (
        <div className="max-w-xl">
          <ActionForm
            title="Create tag"
            action={'/api/v1' + base + '/tags'}
            submitLabel="Create tag"
            onSubmit={async (data, form) => {
              await api(base + '/tags', {
                method: 'POST',
                body: { name: data.get('name'), color: data.get('color') },
              });
              form.reset();
              await refresh();
            }}
          >
            <Field label="Tag name" name="name" required maxLength={50} />
            <Field label="Color" name="color" type="color" defaultValue="#6366f1" required />
          </ActionForm>
        </div>
      )}
      <search>
        <form
          method="get"
          action="/workflows"
          aria-label="Find workflows"
          className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-[minmax(12rem,1fr)_auto_auto_auto] md:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setSearch(String(data.get('search') ?? ''));
            setStatus(String(data.get('status') ?? ''));
            setTagId(String(data.get('tagId') ?? ''));
            setPage(1);
          }}
        >
          <Field
            label="Search by name"
            name="search"
            type="search"
            defaultValue={search}
            maxLength={100}
          />
          <label className="block text-sm font-medium">
            Status
            <select name="status" defaultValue={status} className={controlClass}>
              <option value="">Current workflows</option>
              <option value="DRAFT">Draft</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ACTIVE">Active</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            Tag
            <select name="tagId" defaultValue={tagId} className={controlClass}>
              <option value="">All tags</option>
              {tags.data?.data.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={actionClass}>
            Apply filters
          </button>
        </form>
      </search>
      <p role="status" className="text-sm">
        {notice}
      </p>
      {workflows.isPending && <p role="status">Loading workflows...</p>}
      {workflows.error && (
        <p role="alert" className="text-destructive">
          {workflows.error.message}
        </p>
      )}
      {workflows.data && (
        <section className="space-y-3" aria-labelledby="workflows-heading">
          <div
            className="max-w-full overflow-x-auto rounded-lg border bg-card"
            role="region"
            aria-label="Workflow results"
            tabIndex={0}
          >
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead className="sticky top-0 bg-card">
                <tr>
                  <th scope="col" className="p-3">
                    Name
                  </th>
                  <th scope="col" className="p-3">
                    Status
                  </th>
                  <th scope="col" className="p-3">
                    Tags
                  </th>
                  <th scope="col" className="p-3">
                    Updated
                  </th>
                  <th scope="col" className="p-3">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {workflows.data.data.map((workflow) => (
                  <tr key={workflow.id} className="border-t">
                    <th scope="row" className="p-3 font-medium">
                      <Link className="underline" to={'/workflows/' + workflow.id}>
                        {workflow.name}
                      </Link>
                    </th>
                    <td className="p-3">{workflow.status}</td>
                    <td className="p-3">
                      {workflow.tags.map((tag) => tag.name).join(', ') || '—'}
                    </td>
                    <td className="p-3">{new Date(workflow.updatedAt).toLocaleDateString()}</td>
                    <td className="p-3">
                      {canWrite && (
                        <button
                          type="button"
                          disabled={busy}
                          className="min-h-12 underline disabled:opacity-50"
                          onClick={() =>
                            void act(
                              () =>
                                api(base + '/workflows/' + workflow.id + '/duplicate', {
                                  method: 'POST',
                                  body: {},
                                }),
                              'Workflow duplicated.',
                            )
                          }
                        >
                          Duplicate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {workflows.data.meta.total === 0 && <p>No workflows match these filters.</p>}
          <div className="flex items-center gap-3 text-sm">
            <button
              type="button"
              className="min-h-12 rounded border px-3 disabled:opacity-50"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} of{' '}
              {Math.max(1, Math.ceil(workflows.data.meta.total / workflows.data.meta.pageSize))}
            </span>
            <button
              type="button"
              className="min-h-12 rounded border px-3 disabled:opacity-50"
              disabled={page * workflows.data.meta.pageSize >= workflows.data.meta.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </section>
      )}
      {canWrite && !!tags.data?.data.length && (
        <section aria-labelledby="tags-heading" className="space-y-2">
          <h2 id="tags-heading" className="text-lg font-semibold">
            Tags
          </h2>
          <ul className="flex flex-wrap gap-2">
            {tags.data.data.map((tag) => (
              <li key={tag.id} className="flex items-center gap-2 rounded border px-3 py-2">
                <span
                  className="size-3 rounded-full"
                  style={{ backgroundColor: tag.color }}
                  aria-hidden
                />
                {tag.name}
                <button
                  type="button"
                  className="min-h-10 underline"
                  onClick={() => setEditingTagId(tag.id)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="min-h-10 underline"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => api(base + '/tags/' + tag.id, { method: 'DELETE' }),
                      'Tag deleted.',
                    )
                  }
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
          {editingTag && (
            <div className="max-w-xl">
              <ActionForm
                key={editingTag.id}
                title={'Edit tag ' + editingTag.name}
                action={'/api/v1' + base + '/tags/' + editingTag.id}
                submitLabel="Save tag"
                onSubmit={async (data) => {
                  await api(base + '/tags/' + editingTag.id, {
                    method: 'PATCH',
                    body: { name: data.get('name'), color: data.get('color') },
                  });
                  await refresh();
                  setEditingTagId(null);
                }}
              >
                <Field
                  label="Tag name"
                  name="name"
                  defaultValue={editingTag.name}
                  required
                  maxLength={50}
                />
                <Field
                  label="Color"
                  name="color"
                  type="color"
                  defaultValue={editingTag.color}
                  required
                />
                <button
                  type="button"
                  className="min-h-12 underline"
                  onClick={() => setEditingTagId(null)}
                >
                  Cancel editing
                </button>
              </ActionForm>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
