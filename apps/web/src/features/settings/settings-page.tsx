import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ASSIGNABLE_ROLES,
  canAssignRole,
  canManageMember,
  hasPermission,
  type AssignableRole,
  type Invitation,
  type Member,
  type OffsetPage,
  type Workspace,
  createInvitationRequestSchema,
  createWorkspaceRequestSchema,
} from '@flowforge/shared-types';
import { ActionForm, Field, actionClass, controlClass } from '@/components/common/forms';
import { useAuth } from '@/features/auth/auth-provider';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { ProfileSettings } from './profile-settings';

export function SettingsPage() {
  const { session, reload } = useAuth();
  const { workspace, select } = useWorkspace();
  const queryClient = useQueryClient();
  const [memberPage, setMemberPage] = useState(1);
  const [invitationPage, setInvitationPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const base = '/workspaces/' + workspace?.id;
  const manage = workspace && hasPermission(workspace.role, 'members.manage');
  const members = useQuery({
    queryKey: ['members', workspace?.id, memberPage, filter],
    queryFn: () =>
      api<OffsetPage<Member>>(
        base + '/members?page=' + memberPage + '&search=' + encodeURIComponent(filter),
      ),
    enabled: !!workspace,
  });
  const invitations = useQuery({
    queryKey: ['invitations', workspace?.id, invitationPage],
    queryFn: () => api<OffsetPage<Invitation>>(base + '/invitations?page=' + invitationPage),
    enabled: !!manage,
  });
  async function changed() {
    await reload();
    await queryClient.invalidateQueries({ queryKey: ['members'] });
    await queryClient.invalidateQueries({ queryKey: ['invitations'] });
  }
  async function act(operation: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await operation();
      await changed();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <ProfileSettings />
        <section aria-label="Workspaces" className="space-y-5">
          <ActionForm
            title="Create workspace"
            action="/api/v1/workspaces"
            submitLabel="Create workspace"
            onSubmit={async (data) => {
              const parsed = createWorkspaceRequestSchema.safeParse(Object.fromEntries(data));
              if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
              const result = await api<{ data: Workspace }>('/workspaces', {
                method: 'POST',
                body: parsed.data,
              });
              await changed();
              select(result.data.id);
            }}
          >
            <Field label="Workspace name" name="name" required maxLength={100} />
          </ActionForm>
          {workspace && hasPermission(workspace.role, 'workspace.update') && (
            <ActionForm
              key={workspace.id}
              title="Workspace details"
              action={'/api/v1' + base}
              submitLabel="Rename workspace"
              onSubmit={async (data) => {
                await api(base, { method: 'PATCH', body: { name: data.get('name') } });
                await changed();
              }}
            >
              <Field
                label="Workspace name"
                name="name"
                required
                maxLength={100}
                defaultValue={workspace.name}
              />
            </ActionForm>
          )}
          {workspace?.role === 'OWNER' && !workspace.isPersonal && (
            <ActionForm
              title="Delete workspace"
              action={'/api/v1' + base}
              submitLabel="Delete workspace permanently"
              onSubmit={async (data) => {
                await api(base, {
                  method: 'DELETE',
                  body: { confirmName: data.get('confirmName') },
                });
                await changed();
              }}
            >
              <Field
                label={'Type ' + workspace.name + ' to confirm deletion'}
                name="confirmName"
                required
                maxLength={100}
              />
              <p className="text-sm text-muted-foreground">
                This permanently deletes this workspace and its data.
              </p>
            </ActionForm>
          )}
        </section>
      </div>
      {workspace && (
        <section aria-labelledby="members-heading" className="space-y-4">
          <h2 id="members-heading" className="text-xl font-semibold">
            Members of {workspace.name}
          </h2>
          <form
            method="get"
            action="/settings"
            aria-label="Find members"
            onSubmit={(event) => {
              event.preventDefault();
              setFilter(String(new FormData(event.currentTarget).get('search') ?? ''));
              setMemberPage(1);
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <Field label="Search members" name="search" type="search" maxLength={100} />
            <button type="submit" className={actionClass}>
              Search
            </button>
          </form>
          <p role="status">{notice}</p>
          {members.isPending && <p role="status">Loading members...</p>}
          {members.error && <p role="alert">{members.error.message}</p>}
          <ul className="grid gap-3 lg:grid-cols-2">
            {members.data?.data.map((member) => (
              <li key={member.id} className="space-y-3 rounded-lg border bg-card p-4">
                <p className="font-medium">
                  {member.user.name}{' '}
                  <span className="text-sm text-muted-foreground">
                    ({member.role.toLowerCase()})
                  </span>
                </p>
                <p className="break-all text-sm text-muted-foreground">{member.user.email}</p>
                {manage && canManageMember(workspace.role, member.role) && (
                  <ActionForm
                    title={'Role for ' + member.user.name}
                    action={'/api/v1' + base + '/members/' + member.id}
                    submitLabel="Save role"
                    onSubmit={async (data) => {
                      await api(base + '/members/' + member.id, {
                        method: 'PATCH',
                        body: { role: data.get('role') },
                      });
                      await changed();
                    }}
                  >
                    <label className="block text-sm">
                      Role
                      <select name="role" defaultValue={member.role} className={controlClass}>
                        {ASSIGNABLE_ROLES.filter((role) => canAssignRole(workspace.role, role)).map(
                          (role) => (
                            <option key={role}>{role}</option>
                          ),
                        )}
                      </select>
                    </label>
                  </ActionForm>
                )}
                {member.role !== 'OWNER' &&
                  (member.user.id === session?.user.id ||
                    (manage && canManageMember(workspace.role, member.role))) && (
                    <button
                      type="button"
                      disabled={busy}
                      className="min-h-12 rounded-md border px-4 text-sm"
                      onClick={() => {
                        void act(() => api(base + '/members/' + member.id, { method: 'DELETE' }));
                      }}
                    >
                      {member.user.id === session?.user.id ? 'Leave workspace' : 'Remove member'}
                    </button>
                  )}
                {workspace.role === 'OWNER' && member.role !== 'OWNER' && (
                  <ActionForm
                    title={'Transfer ownership to ' + member.user.name}
                    action={'/api/v1' + base + '/transfer-ownership'}
                    submitLabel="Transfer ownership"
                    onSubmit={async () => {
                      await api(base + '/transfer-ownership', {
                        method: 'POST',
                        body: { memberId: member.id },
                      });
                      await changed();
                    }}
                  >
                    <label className="flex min-h-12 items-center gap-2">
                      <input type="checkbox" name="confirmTransfer" required />I understand I will
                      become an Admin.
                    </label>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
          {members.data && (
            <Pagination
              page={memberPage}
              total={members.data.meta.total}
              onChange={setMemberPage}
            />
          )}
          {manage && (
            <>
              <ActionForm
                title="Invite a teammate"
                action={'/api/v1' + base + '/invitations'}
                submitLabel="Send invitation"
                onSubmit={async (data, form) => {
                  const parsed = createInvitationRequestSchema.safeParse(Object.fromEntries(data));
                  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
                  await api(base + '/invitations', { method: 'POST', body: parsed.data });
                  form.reset();
                  await changed();
                  return 'Invitation sent.';
                }}
              >
                <Field
                  label="Teammate email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={255}
                  required
                />
                <label className="block text-sm">
                  Invitation role
                  <select
                    name="role"
                    defaultValue={'EDITOR' satisfies AssignableRole}
                    className={controlClass}
                  >
                    {ASSIGNABLE_ROLES.filter((role) => canAssignRole(workspace.role, role)).map(
                      (role) => (
                        <option key={role}>{role}</option>
                      ),
                    )}
                  </select>
                </label>
              </ActionForm>
              <h3 className="text-lg font-semibold">Pending invitations</h3>
              {invitations.isPending && <p role="status">Loading invitations...</p>}
              {invitations.error && <p role="alert">{invitations.error.message}</p>}
              <ul className="space-y-2">
                {invitations.data?.data.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <span className="break-all">
                      {invite.email} · {invite.role.toLowerCase()}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      className="min-h-12 rounded-md border px-4 text-sm"
                      onClick={() => {
                        void act(() =>
                          api(base + '/invitations/' + invite.id, { method: 'DELETE' }),
                        );
                      }}
                    >
                      Revoke invitation
                    </button>
                  </li>
                ))}
              </ul>
              {invitations.data && (
                <Pagination
                  page={invitationPage}
                  total={invitations.data.meta.total}
                  onChange={setInvitationPage}
                />
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <button
        type="button"
        className="min-h-12 rounded-md border px-3"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Previous
      </button>
      <span>
        Page {page} · {total} total
      </span>
      <button
        type="button"
        className="min-h-12 rounded-md border px-3"
        disabled={page * 20 >= total}
        onClick={() => onChange(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
