import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, Search, Tags, Trash2, X } from 'lucide-react';
import { hasPermission, type OffsetPage } from '@flowforge/shared-types';
import { controlClass } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Tag, WorkflowSummary } from './types';
import { CreateWorkflowDialog } from './create-workflow-dialog';

const selectClass = cn(controlClass, 'w-full md:w-44');

const STATUS_TONE: Record<WorkflowSummary['status'], string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  INACTIVE: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  DRAFT: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  ARCHIVED: 'bg-muted text-muted-foreground',
};

function WorkflowStatus({ workflow }: { workflow: WorkflowSummary }) {
  const status = workflow.status;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('rounded px-2 py-0.5 text-xs font-medium', STATUS_TONE[status])}>
        {status.charAt(0) + status.slice(1).toLowerCase()}
      </span>
      {workflow.hasUnpublishedChanges && (
        <span className="text-xs text-muted-foreground">Unpublished changes</span>
      )}
    </span>
  );
}

function TagChip({ tag }: { tag: Tag }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
      <span className="size-2 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
      {tag.name}
    </span>
  );
}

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
  const [showTags, setShowTags] = useState(false);
  const base = '/workspaces/' + workspace?.id;
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const tags = useQuery({
    queryKey: ['tags', workspace?.id],
    queryFn: () => api<{ data: Tag[] }>(base + '/tags'),
    enabled: !!workspace,
  });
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
  const filtered = !!(search || status || tagId);
  const meta = workflows.data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;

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
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="workflows-heading" className="text-2xl font-semibold tracking-tight">
            Workflows
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage drafts and published versions in {workspace?.name}.
          </p>
        </div>
        {canWrite && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              className="h-10"
              aria-expanded={showTags}
              aria-controls="tags-panel"
              onClick={() => setShowTags(!showTags)}
            >
              <Tags aria-hidden />
              Manage tags
            </Button>
            <CreateWorkflowDialog
              base={base}
              tags={tags.data?.data ?? []}
              onCreated={async (id) => {
                await refresh();
                void navigate('/workflows/' + id);
              }}
            />
          </div>
        )}
      </div>

      {canWrite && showTags && (
        <TagsPanel
          base={base}
          tags={tags.data?.data ?? []}
          busy={busy}
          onChanged={refresh}
          onDelete={(tag) =>
            void act(() => api(base + '/tags/' + tag.id, { method: 'DELETE' }), 'Tag deleted.')
          }
          onClose={() => setShowTags(false)}
        />
      )}

      <search>
        <form
          method="get"
          action="/workflows"
          aria-label="Find workflows"
          className="flex flex-col gap-2 md:flex-row md:items-center"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setSearch(String(data.get('search') ?? ''));
            setStatus(String(data.get('status') ?? ''));
            setTagId(String(data.get('tagId') ?? ''));
            setPage(1);
          }}
        >
          <label className="relative flex-1">
            <span className="sr-only">Search by name</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              name="search"
              type="search"
              defaultValue={search}
              maxLength={100}
              placeholder="Search by name"
              className={cn(controlClass, 'pl-9')}
            />
          </label>
          <label>
            <span className="sr-only">Status</span>
            <select name="status" defaultValue={status} className={selectClass}>
              <option value="">Current workflows</option>
              <option value="DRAFT">Draft</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ACTIVE">Active</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
          <label>
            <span className="sr-only">Tag</span>
            <select name="tagId" defaultValue={tagId} className={selectClass}>
              <option value="">All tags</option>
              {tags.data?.data.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" className="h-10">
            Apply filters
          </Button>
        </form>
      </search>

      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>
        {notice}
      </p>
      {workflows.isLoading && <ListSkeleton label="Loading workflows..." />}
      {workflows.error && (
        <p role="alert" className="text-destructive">
          {workflows.error.message}
        </p>
      )}
      {workflows.data && meta && (
        <section className="space-y-3" aria-labelledby="workflows-heading">
          <div
            className="max-w-full overflow-x-auto rounded-lg border bg-card"
            role="region"
            aria-label="Workflow results"
            tabIndex={0}
          >
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Tags
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Updated
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {workflows.data.data.map((workflow) => (
                  <tr key={workflow.id} className="border-t first:border-t-0 hover:bg-muted/40">
                    <th scope="row" className="px-4 py-3 font-medium">
                      <Link className="hover:underline" to={'/workflows/' + workflow.id}>
                        {workflow.name}
                      </Link>
                      {workflow.description && (
                        <p className="max-w-md truncate text-xs font-normal text-muted-foreground">
                          {workflow.description}
                        </p>
                      )}
                    </th>
                    <td className="px-4 py-3">
                      <WorkflowStatus workflow={workflow} />
                    </td>
                    <td className="px-4 py-3">
                      {workflow.tags.length ? (
                        <span className="flex flex-wrap gap-1">
                          {workflow.tags.map((tag) => (
                            <TagChip key={tag.id} tag={tag} />
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(workflow.updatedAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canWrite && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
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
                          <Copy aria-hidden />
                          Duplicate
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {workflows.data.data.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                      {meta.total > 0
                        ? 'No workflows on this page.'
                        : filtered
                          ? 'No workflows match these filters.'
                          : canWrite
                            ? 'No workflows yet. Create one to get started.'
                            : 'No workflows yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {(pages > 1 || page > 1) && (
            <nav
              aria-label="Pagination"
              className="flex items-center justify-between gap-3 text-sm text-muted-foreground"
            >
              <span>
                Page {page} of {pages}
              </span>
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </span>
            </nav>
          )}
        </section>
      )}
    </div>
  );
}

function TagsPanel({
  base,
  tags,
  busy,
  onChanged,
  onDelete,
  onClose,
}: {
  base: string;
  tags: Tag[];
  busy: boolean;
  onChanged: () => Promise<void>;
  onDelete: (tag: Tag) => void;
  onClose: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = tags.find((tag) => tag.id === editingId) ?? null;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = { name: data.get('name'), color: data.get('color') };
    setPending(true);
    setError('');
    try {
      if (editing) await api(base + '/tags/' + editing.id, { method: 'PATCH', body });
      else await api(base + '/tags', { method: 'POST', body });
      form.reset();
      setEditingId(null);
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The request failed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      id="tags-panel"
      aria-labelledby="tags-heading"
      className="space-y-4 rounded-lg border bg-card p-4"
    >
      <div className="flex items-center justify-between">
        <h2 id="tags-heading" className="font-semibold">
          Tags
        </h2>
        <Button variant="ghost" size="icon" aria-label="Close tags" onClick={onClose}>
          <X />
        </Button>
      </div>
      <form
        key={editing ? editing.id + editing.name + editing.color : 'new'}
        onSubmit={submit}
        aria-label={editing ? 'Edit tag ' + editing.name : 'Create tag'}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="block min-w-48 flex-1 space-y-1.5 text-sm font-medium">
          <span>Tag name *</span>
          <input
            name="name"
            required
            maxLength={50}
            defaultValue={editing?.name}
            className={controlClass}
          />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Color *</span>
          <input
            name="color"
            type="color"
            required
            defaultValue={editing?.color ?? '#6366f1'}
            className={cn(controlClass, 'w-20 cursor-pointer p-1')}
          />
        </label>
        <Button type="submit" className="h-10" disabled={pending}>
          {pending ? 'Working...' : editing ? 'Save tag' : 'Create tag'}
        </Button>
        {editing && (
          <Button type="button" variant="ghost" className="h-10" onClick={() => setEditingId(null)}>
            Cancel editing
          </Button>
        )}
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {tags.length ? (
        <ul className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <li
              key={tag.id}
              className="flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-3 text-sm"
            >
              <span
                className="mr-1 size-2.5 rounded-full"
                style={{ backgroundColor: tag.color }}
                aria-hidden
              />
              {tag.name}
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={'Edit ' + tag.name}
                onClick={() => setEditingId(tag.id)}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={'Delete ' + tag.name}
                disabled={busy}
                onClick={() => onDelete(tag)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No tags yet.</p>
      )}
    </section>
  );
}
