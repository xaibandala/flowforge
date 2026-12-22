import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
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
import { ActionForm, Field, controlClass } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-provider';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ProfileSettings } from './profile-settings';

const PAGE_SIZE = 20;

const ROLE_TONE: Record<string, string> = {
  OWNER: 'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
  ADMIN: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  EDITOR: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  VIEWER: 'bg-muted text-muted-foreground',
};

const roleLabel = (role: string) => role.charAt(0) + role.slice(1).toLowerCase();

function RoleBadge({ role }: { role: string }) {
  return (
    <span className={cn('rounded px-2 py-0.5 text-xs font-medium', ROLE_TONE[role])}>
      {roleLabel(role)}
    </span>
  );
}

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground"
    >
      {initials || '?'}
    </span>
  );
}

/** One settings area: title and description on the left, its cards on the right. */
function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 border-t py-8 first:border-t-0 first:pt-0 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10"
    >
      <div className="space-y-1">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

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
  const manage = !!workspace && hasPermission(workspace.role, 'members.manage');
  const assignable = workspace
    ? ASSIGNABLE_ROLES.filter((role) => canAssignRole(workspace.role, role))
    : [];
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
    enabled: manage,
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
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your account, your workspaces and who can use them.
        </p>
      </div>

      <div>
        <SettingsSection
          id="profile-heading"
          title="Profile"
          description="Your name, sign-in email and password."
        >
          <ProfileSettings />
        </SettingsSection>

        <SettingsSection
          id="workspace-heading"
          title="Workspace"
          description={
            workspace
              ? `Settings for ${workspace.name}, and new workspaces you own.`
              : 'Create a workspace to start building workflows.'
          }
        >
          {workspace && hasPermission(workspace.role, 'workspace.update') && (
            <ActionForm
              key={workspace.id}
              title="Workspace details"
              description="The name members see in the workspace switcher."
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
          <ActionForm
            title="Create workspace"
            description="A separate space with its own workflows, credentials and members."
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
          {workspace?.role === 'OWNER' && !workspace.isPersonal && (
            <ActionForm
              danger
              title="Delete workspace"
              description="This permanently deletes the workspace with its workflows, executions and credentials. It cannot be undone."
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
                autoComplete="off"
              />
            </ActionForm>
          )}
        </SettingsSection>

        {workspace && (
          <SettingsSection
            id="members-heading"
            title="Members"
            description={`People with access to ${workspace.name} and their roles.`}
          >
            <form
              method="get"
              action="/settings"
              aria-label="Find members"
              onSubmit={(event) => {
                event.preventDefault();
                setFilter(String(new FormData(event.currentTarget).get('search') ?? ''));
                setMemberPage(1);
              }}
              className="flex gap-2"
            >
              <label className="relative flex-1">
                <span className="sr-only">Search members</span>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <input
                  name="search"
                  type="search"
                  maxLength={100}
                  placeholder="Search by name or email"
                  className={cn(controlClass, 'pl-9')}
                />
              </label>
              <Button type="submit" variant="outline" className="h-10">
                Search
              </Button>
            </form>
            <p role="status" className={notice ? 'text-sm text-destructive' : 'sr-only'}>
              {notice}
            </p>
            {members.isLoading && <ListSkeleton label="Loading members..." rows={3} />}
            {members.error && (
              <p role="alert" className="text-sm text-destructive">
                {members.error.message}
              </p>
            )}
            {members.data && (
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {members.data.data.map((member) => {
                  const self = member.user.id === session?.user.id;
                  const canManage = manage && canManageMember(workspace.role, member.role);
                  return (
                    <li key={member.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <Avatar name={member.user.name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {member.user.name}
                          {self && (
                            <span className="font-normal text-muted-foreground"> (you)</span>
                          )}
                        </p>
                        <p className="truncate text-sm text-muted-foreground">
                          {member.user.email}
                        </p>
                      </div>
                      {canManage ? (
                        <ActionForm
                          inline
                          title={'Role for ' + member.user.name}
                          action={'/api/v1' + base + '/members/' + member.id}
                          submitLabel="Save role"
                          onSubmit={async (data) => {
                            await api(base + '/members/' + member.id, {
                              method: 'PATCH',
                              body: { role: data.get('role') },
                            });
                            await changed();
                            return 'Role saved.';
                          }}
                        >
                          <label>
                            <span className="sr-only">Role</span>
                            <select
                              name="role"
                              defaultValue={member.role}
                              className={cn(controlClass, 'h-9 w-32')}
                            >
                              {assignable.map((role) => (
                                <option key={role} value={role}>
                                  {roleLabel(role)}
                                </option>
                              ))}
                            </select>
                          </label>
                        </ActionForm>
                      ) : (
                        <RoleBadge role={member.role} />
                      )}
                      {member.role !== 'OWNER' && (self || canManage) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => {
                            void act(() =>
                              api(base + '/members/' + member.id, { method: 'DELETE' }),
                            );
                          }}
                        >
                          {self ? 'Leave workspace' : 'Remove member'}
                        </Button>
                      )}
                      {workspace.role === 'OWNER' && member.role !== 'OWNER' && (
                        <details className="basis-full text-sm">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                            Transfer ownership to {member.user.name}
                          </summary>
                          <div className="mt-2 rounded-lg border bg-muted/40 p-3">
                            <ActionForm
                              inline
                              danger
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
                              <label className="flex flex-1 items-center gap-2 self-center">
                                <input
                                  type="checkbox"
                                  name="confirmTransfer"
                                  required
                                  className="size-4 accent-primary"
                                />
                                I understand I will become an Admin.
                              </label>
                            </ActionForm>
                          </div>
                        </details>
                      )}
                    </li>
                  );
                })}
                {members.data.data.length === 0 && (
                  <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {filter ? 'No members match this search.' : 'No members on this page.'}
                  </li>
                )}
              </ul>
            )}
            {members.data && (
              <Pagination
                label="Members pages"
                page={memberPage}
                total={members.data.meta.total}
                onChange={setMemberPage}
              />
            )}
          </SettingsSection>
        )}

        {workspace && manage && (
          <SettingsSection
            id="invitations-heading"
            title="Invitations"
            description="Invite teammates by email. Links expire after 7 days."
          >
            <div className="rounded-xl border bg-card p-5">
              <ActionForm
                inline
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
                <div className="min-w-56 flex-1">
                  <Field
                    label="Teammate email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={255}
                    required
                  />
                </div>
                <label className="block space-y-1.5 text-sm font-medium">
                  <span className="block">Invitation role</span>
                  <select
                    name="role"
                    defaultValue={'EDITOR' satisfies AssignableRole}
                    className={cn(controlClass, 'w-36')}
                  >
                    {assignable.map((role) => (
                      <option key={role} value={role}>
                        {roleLabel(role)}
                      </option>
                    ))}
                  </select>
                </label>
              </ActionForm>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Pending invitations</h3>
              {invitations.isLoading && <ListSkeleton label="Loading invitations..." rows={2} />}
              {invitations.error && (
                <p role="alert" className="text-sm text-destructive">
                  {invitations.error.message}
                </p>
              )}
              {invitations.data && (
                <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                  {invitations.data.data.map((invite) => (
                    <li key={invite.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <span className="min-w-0 flex-1 truncate text-sm">{invite.email}</span>
                      <RoleBadge role={invite.role} />
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => {
                          void act(() =>
                            api(base + '/invitations/' + invite.id, { method: 'DELETE' }),
                          );
                        }}
                      >
                        Revoke invitation
                      </Button>
                    </li>
                  ))}
                  {invitations.data.data.length === 0 && (
                    <li className="px-4 py-6 text-center text-sm text-muted-foreground">
                      No pending invitations.
                    </li>
                  )}
                </ul>
              )}
              {invitations.data && (
                <Pagination
                  label="Invitation pages"
                  page={invitationPage}
                  total={invitations.data.meta.total}
                  onChange={setInvitationPage}
                />
              )}
            </div>
          </SettingsSection>
        )}
      </div>
    </div>
  );
}

/** Shown only when there is more than one page, or the current page is past the end. */
function Pagination({
  label,
  page,
  total,
  onChange,
}: {
  label: string;
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1 && page <= 1) return null;
  return (
    <nav
      aria-label={label}
      className="flex items-center justify-between gap-3 text-sm text-muted-foreground"
    >
      <span>
        Page {page} of {pages} · {total} total
      </span>
      <span className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          Next
        </Button>
      </span>
    </nav>
  );
}
