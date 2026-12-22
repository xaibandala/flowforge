import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import Alert from '@mui/material/Alert';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Checkbox from '@mui/material/Checkbox';
import Chip, { type ChipProps } from '@mui/material/Chip';
import FormControlLabel from '@mui/material/FormControlLabel';
import InputAdornment from '@mui/material/InputAdornment';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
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
import { ActionForm, Field, visuallyHidden } from '@/components/common/forms';
import { PageHeader } from '@/components/common/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-provider';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import { ProfileSettings } from './profile-settings';

const PAGE_SIZE = 20;

const ROLE_TONE: Record<string, ChipProps['color']> = {
  OWNER: 'primary',
  ADMIN: 'info',
  EDITOR: 'success',
  VIEWER: 'default',
};

const roleLabel = (role: string) => role.charAt(0) + role.slice(1).toLowerCase();

/** Bordered list inside a card; rows are separated by dividers. */
const listSx = {
  m: 0,
  p: 0,
  listStyle: 'none',
  '& > li + li': { borderTop: 1, borderColor: 'divider' },
} as const;

const rowSx = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 1.5,
  px: 2,
  py: 1.5,
} as const;

const emptyRowSx = {
  px: 2,
  py: 4,
  textAlign: 'center',
  typography: 'body2',
  color: 'text.secondary',
};

function RoleBadge({ role }: { role: string }) {
  return <Chip variant="outlined" color={ROLE_TONE[role] ?? 'default'} label={roleLabel(role)} />;
}

function MemberAvatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
  return (
    <Avatar
      aria-hidden
      sx={{
        width: 36,
        height: 36,
        fontSize: '0.875rem',
        fontWeight: 500,
        bgcolor: 'action.selected',
        color: 'text.primary',
      }}
    >
      {initials || '?'}
    </Avatar>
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
    <Box
      component="section"
      aria-labelledby={id}
      sx={{
        display: 'grid',
        gap: { xs: 2, lg: 5 },
        gridTemplateColumns: { lg: '16rem minmax(0, 1fr)' },
        borderTop: 1,
        borderColor: 'divider',
        py: 4,
        '&:first-of-type': { borderTop: 0, pt: 0 },
      }}
    >
      <Box>
        <Typography id={id} variant="h3" component="h2">
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {description}
        </Typography>
      </Box>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        {children}
      </Stack>
    </Box>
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
    <>
      <PageHeader
        title="Settings"
        description="Manage your account, your workspaces and who can use them."
      />

      <Box>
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
            <Box
              component="form"
              method="get"
              action="/settings"
              aria-label="Find members"
              onSubmit={(event) => {
                event.preventDefault();
                setFilter(String(new FormData(event.currentTarget).get('search') ?? ''));
                setMemberPage(1);
              }}
              sx={{ display: 'flex', gap: 1 }}
            >
              <TextField
                name="search"
                type="search"
                placeholder="Search by name or email"
                slotProps={{
                  htmlInput: { maxLength: 100, 'aria-label': 'Search members' },
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <Search size={16} aria-hidden />
                      </InputAdornment>
                    ),
                  },
                }}
              />
              <Button type="submit" variant="outlined" sx={{ flexShrink: 0 }}>
                Search
              </Button>
            </Box>
            <Typography
              role="status"
              variant="body2"
              color="error"
              sx={notice ? undefined : visuallyHidden}
            >
              {notice}
            </Typography>
            {members.isLoading && <ListSkeleton label="Loading members..." rows={3} />}
            {members.error && (
              <Alert severity="error" role="alert">
                {members.error.message}
              </Alert>
            )}
            {members.data && (
              <Card>
                <Box component="ul" sx={listSx}>
                  {members.data.data.map((member) => {
                    const self = member.user.id === session?.user.id;
                    const canManage = manage && canManageMember(workspace.role, member.role);
                    return (
                      <Box component="li" key={member.id} sx={rowSx}>
                        <MemberAvatar name={member.user.name} />
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
                            {member.user.name}
                            {self && (
                              <Box
                                component="span"
                                sx={{ fontWeight: 400, color: 'text.secondary' }}
                              >
                                {' '}
                                (you)
                              </Box>
                            )}
                          </Typography>
                          <Typography variant="body2" color="text.secondary" noWrap>
                            {member.user.email}
                          </Typography>
                        </Box>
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
                            <Select
                              name="role"
                              defaultValue={member.role}
                              inputProps={{ 'aria-label': 'Role' }}
                              sx={{ width: 128 }}
                            >
                              {assignable.map((role) => (
                                <MenuItem key={role} value={role}>
                                  {roleLabel(role)}
                                </MenuItem>
                              ))}
                            </Select>
                          </ActionForm>
                        ) : (
                          <RoleBadge role={member.role} />
                        )}
                        {member.role !== 'OWNER' && (self || canManage) && (
                          <Button
                            size="small"
                            color="error"
                            disabled={busy}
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
                          <Box
                            component="details"
                            sx={{
                              flexBasis: '100%',
                              typography: 'body2',
                              '& > summary': {
                                cursor: 'pointer',
                                color: 'text.secondary',
                                '&:hover': { color: 'text.primary' },
                              },
                            }}
                          >
                            <summary>Transfer ownership to {member.user.name}</summary>
                            <Box
                              sx={{
                                mt: 1,
                                p: 1.5,
                                border: 1,
                                borderColor: 'divider',
                                borderRadius: 2,
                                bgcolor: 'action.hover',
                              }}
                            >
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
                                <FormControlLabel
                                  control={
                                    <Checkbox name="confirmTransfer" required size="small" />
                                  }
                                  label="I understand I will become an Admin."
                                  slotProps={{ typography: { variant: 'body2' } }}
                                  sx={{ flex: 1, alignSelf: 'center', m: 0 }}
                                />
                              </ActionForm>
                            </Box>
                          </Box>
                        )}
                      </Box>
                    );
                  })}
                  {members.data.data.length === 0 && (
                    <Box component="li" sx={emptyRowSx}>
                      {filter ? 'No members match this search.' : 'No members on this page.'}
                    </Box>
                  )}
                </Box>
              </Card>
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
            <Card sx={{ p: 2.5 }}>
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
                <Box sx={{ minWidth: 224, flex: 1 }}>
                  <Field
                    label="Teammate email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={255}
                    required
                  />
                </Box>
                <TextField
                  select
                  label="Invitation role"
                  name="role"
                  defaultValue={'EDITOR' satisfies AssignableRole}
                  sx={{ width: 144 }}
                >
                  {assignable.map((role) => (
                    <MenuItem key={role} value={role}>
                      {roleLabel(role)}
                    </MenuItem>
                  ))}
                </TextField>
              </ActionForm>
            </Card>
            <Stack spacing={1}>
              <Typography variant="h4" component="h3" sx={{ fontSize: '0.875rem' }}>
                Pending invitations
              </Typography>
              {invitations.isLoading && <ListSkeleton label="Loading invitations..." rows={2} />}
              {invitations.error && (
                <Alert severity="error" role="alert">
                  {invitations.error.message}
                </Alert>
              )}
              {invitations.data && (
                <Card>
                  <Box component="ul" sx={listSx}>
                    {invitations.data.data.map((invite) => (
                      <Box component="li" key={invite.id} sx={rowSx}>
                        <Typography variant="body2" noWrap sx={{ minWidth: 0, flex: 1 }}>
                          {invite.email}
                        </Typography>
                        <RoleBadge role={invite.role} />
                        <Button
                          size="small"
                          color="error"
                          disabled={busy}
                          onClick={() => {
                            void act(() =>
                              api(base + '/invitations/' + invite.id, { method: 'DELETE' }),
                            );
                          }}
                        >
                          Revoke invitation
                        </Button>
                      </Box>
                    ))}
                    {invitations.data.data.length === 0 && (
                      <Box component="li" sx={{ ...emptyRowSx, py: 3 }}>
                        No pending invitations.
                      </Box>
                    )}
                  </Box>
                </Card>
              )}
              {invitations.data && (
                <Pagination
                  label="Invitation pages"
                  page={invitationPage}
                  total={invitations.data.meta.total}
                  onChange={setInvitationPage}
                />
              )}
            </Stack>
          </SettingsSection>
        )}
      </Box>
    </>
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
    <Box
      component="nav"
      aria-label={label}
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1.5,
        typography: 'body2',
        color: 'text.secondary',
      }}
    >
      <span>
        Page {page} of {pages} · {total} total
      </span>
      <Box component="span" sx={{ display: 'flex', gap: 1 }}>
        <Button
          variant="outlined"
          size="small"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          Previous
        </Button>
        <Button
          variant="outlined"
          size="small"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          Next
        </Button>
      </Box>
    </Box>
  );
}
