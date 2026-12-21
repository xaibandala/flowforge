import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { builtInNodeTypes, credentialTypes, getCredentialType } from '@flowforge/nodes';
import {
  hasPermission,
  type CredentialDto,
  type CredentialTestResponse,
  type OffsetPage,
} from '@flowforge/shared-types';
import { Plus } from 'lucide-react';
import { actionClass } from '@/components/common/forms';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { ApiRequestError, api } from '@/lib/api';
import { CredentialDialog } from './credential-form';
import { ListSkeleton } from '@/components/ui/skeleton';

const PAGE_SIZE = 20;

/** Message for C5's 409, naming the workflows that still use the credential. */
export function deleteErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === 'CREDENTIAL_IN_USE') {
    const workflows = (error.details as { workflows?: { name: string }[] } | undefined)?.workflows;
    if (workflows?.length)
      return `Still used by: ${workflows.map((workflow) => workflow.name).join(', ')}. Remove it from those workflows first.`;
  }
  return error instanceof Error ? error.message : 'Could not delete the credential.';
}

export function CredentialsPage() {
  const { workspace } = useWorkspace();
  const queries = useQueryClient();
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState<{ credential?: CredentialDto } | null>(null);
  const base = '/workspaces/' + workspace?.id;
  const canWrite = !!workspace && hasPermission(workspace.role, 'credentials.write');
  const list = useQuery({
    queryKey: ['credentials', workspace?.id, page],
    queryFn: () =>
      api<OffsetPage<CredentialDto>>(`${base}/credentials?page=${page}&pageSize=${PAGE_SIZE}`),
    enabled: !!workspace,
  });

  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['credentials', workspace?.id] });
  }

  async function run(id: string, operation: () => Promise<string>) {
    if (busy) return;
    setBusy(id);
    setNotice('');
    try {
      setNotice(await operation());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The request failed.');
    } finally {
      setBusy('');
    }
  }

  const total = list.data?.meta.total ?? 0;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Credentials</h1>
          <p className="text-sm text-muted-foreground">
            Passwords and tokens nodes use in {workspace?.name}. They are encrypted and never shown
            again after saving.
          </p>
        </div>
        {canWrite && (
          <button type="button" className={actionClass} onClick={() => setDialog({})}>
            <Plus className="size-4" aria-hidden />
            Add credential
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className="text-sm">
        {notice}
      </p>
      {list.isError && (
        <p role="alert" className="text-destructive">
          Could not load credentials.
        </p>
      )}
      {list.isPending && <ListSkeleton label="Loading credentials..." rows={3} />}
      {list.isSuccess && total === 0 && (
        <p className="rounded-lg border bg-card p-6 text-muted-foreground">
          No credentials yet. Add one to use SMTP or authenticated HTTP requests in workflows.
        </p>
      )}
      {!!list.data?.data.length && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Credentials</caption>
            <thead className="bg-muted/50">
              <tr>
                <th scope="col" className="p-3">
                  Name
                </th>
                <th scope="col" className="p-3">
                  Type
                </th>
                <th scope="col" className="p-3">
                  Last used
                </th>
                <th scope="col" className="p-3">
                  Created by
                </th>
                {canWrite && (
                  <th scope="col" className="p-3">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {list.data.data.map((item) => (
                <tr key={item.id} className="border-t">
                  <th scope="row" className="p-3 font-medium">
                    {item.name}
                  </th>
                  <td className="p-3">{getCredentialType(item.type)?.displayName ?? item.type}</td>
                  <td className="p-3">
                    {item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="p-3">{item.createdBy?.name ?? '—'}</td>
                  {canWrite && (
                    <td className="p-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        {getCredentialType(item.type)?.testable && (
                          <button
                            type="button"
                            className="min-h-10 rounded-md border px-3"
                            disabled={!!busy}
                            onClick={() =>
                              void run(item.id, async () => {
                                const result = await api<{ data: CredentialTestResponse }>(
                                  `${base}/credentials/${item.id}/test`,
                                  { method: 'POST' },
                                );
                                return `${item.name}: ${result.data.message}`;
                              })
                            }
                          >
                            {busy === item.id ? 'Testing…' : 'Test'}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Edit ${item.name}`}
                          className="min-h-10 rounded-md border px-3"
                          disabled={!!busy}
                          onClick={() =>
                            void run(item.id, async () => {
                              const detail = await api<{ data: CredentialDto }>(
                                `${base}/credentials/${item.id}`,
                              );
                              setDialog({ credential: detail.data });
                              return '';
                            })
                          }
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${item.name}`}
                          className="min-h-10 rounded-md border border-destructive px-3 text-destructive"
                          disabled={!!busy}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Delete ${item.name}? Workflows can no longer use it.`,
                              )
                            )
                              return;
                            void run(item.id, async () => {
                              try {
                                await api(`${base}/credentials/${item.id}`, { method: 'DELETE' });
                              } catch (error) {
                                throw new Error(deleteErrorMessage(error), { cause: error });
                              }
                              await refresh();
                              return `${item.name} deleted.`;
                            });
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > PAGE_SIZE && (
        <nav aria-label="Pages" className="flex items-center gap-3">
          <button
            type="button"
            className="min-h-10 rounded-md border px-3"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span className="text-sm">
            Page {page} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <button
            type="button"
            className="min-h-10 rounded-md border px-3"
            disabled={page * PAGE_SIZE >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
      <Integrations />
      {dialog && (
        <CredentialDialog
          base={base}
          credential={dialog.credential}
          onClose={() => setDialog(null)}
          onDone={async (message) => {
            setDialog(null);
            setNotice(message);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

/** What FlowForge connects to: node types and the credential types they accept. */
function Integrations() {
  const withCredentials = builtInNodeTypes.filter((node) => node.credentialSlots?.length);
  return (
    <section aria-labelledby="integrations-heading" className="space-y-4">
      <h2 id="integrations-heading" className="text-xl font-semibold">
        Integrations
      </h2>
      <ul className="grid gap-4 md:grid-cols-2">
        {credentialTypes.map((type) => (
          <li key={type.type} className="rounded-lg border bg-card p-4">
            <h3 className="font-medium">{type.displayName}</h3>
            <p className="text-sm text-muted-foreground">{type.description}</p>
            <p className="mt-2 text-sm">
              Used by:{' '}
              {withCredentials
                .filter((node) =>
                  node.credentialSlots!.some((slot) => slot.types.includes(type.type)),
                )
                .map((node) => node.displayName)
                .join(', ')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
