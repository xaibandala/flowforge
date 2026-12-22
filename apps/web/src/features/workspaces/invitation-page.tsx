import { Link as RouterLink, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { type AcceptInvitationResponse, type InvitationPreview } from '@flowforge/shared-types';
import { api } from '@/lib/api';
import { ActionForm } from '@/components/common/forms';
import { ListSkeleton } from '@/components/ui/skeleton';
import { AuthLayout } from '@/features/auth/auth-pages';
import { useAuth } from '@/features/auth/auth-provider';

export function InvitationPage() {
  const { token = '' } = useParams();
  const { session, loading, reload } = useAuth();
  const navigate = useNavigate();
  const path = '/invitations/' + encodeURIComponent(token);
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api<{ data: InvitationPreview }>(path, { public: true }),
    retry: false,
  });
  return (
    <AuthLayout title="Workspace invitation">
      {preview.isPending && <ListSkeleton label="Loading invitation..." rows={2} />}
      {preview.error && (
        <Alert severity="error" role="alert">
          {preview.error.message}
        </Alert>
      )}
      {preview.data && (
        <Stack spacing={2}>
          <Typography>
            {preview.data.data.invitedByName ?? 'A teammate'} invited you to{' '}
            <strong>{preview.data.data.workspaceName}</strong> as{' '}
            {preview.data.data.role.toLowerCase()}.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            This invitation is for {preview.data.data.email}.
          </Typography>
          {session ? (
            <ActionForm
              title="Join workspace"
              action={'/api/v1' + path + '/accept'}
              submitLabel="Accept invitation"
              onSubmit={async () => {
                const accepted = await api<{ data: AcceptInvitationResponse }>(path + '/accept', {
                  method: 'POST',
                });
                try {
                  localStorage.setItem('flowforge-workspace', accepted.data.workspace.id);
                } catch {
                  /* Selection falls back to the first workspace. */
                }
                await reload();
                navigate('/settings', { replace: true });
              }}
            >
              <Typography variant="body2">Signed in as {session.user.email}.</Typography>
            </ActionForm>
          ) : (
            !loading && (
              <Box component="nav" aria-label="Accept invitation" sx={{ display: 'flex', gap: 1 }}>
                <Button
                  component={RouterLink}
                  to={'/login?next=' + encodeURIComponent(path)}
                  variant="contained"
                  sx={{ flex: 1 }}
                >
                  Sign in
                </Button>
                <Button
                  component={RouterLink}
                  to={'/register?next=' + encodeURIComponent(path)}
                  variant="outlined"
                  sx={{ flex: 1 }}
                >
                  Create account
                </Button>
              </Box>
            )
          )}
        </Stack>
      )}
    </AuthLayout>
  );
}
