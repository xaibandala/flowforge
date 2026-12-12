import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { type AcceptInvitationResponse, type InvitationPreview } from '@flowforge/shared-types';
import { api } from '@/lib/api';
import { ActionForm } from '@/components/common/forms';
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
      {preview.isPending && <p role="status">Loading invitation...</p>}
      {preview.error && <p role="alert">{preview.error.message}</p>}
      {preview.data && (
        <div className="space-y-4">
          <p>
            {preview.data.data.invitedByName ?? 'A teammate'} invited you to{' '}
            <strong>{preview.data.data.workspaceName}</strong> as{' '}
            {preview.data.data.role.toLowerCase()}.
          </p>
          <p className="text-sm text-muted-foreground">
            This invitation is for {preview.data.data.email}.
          </p>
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
              <p>Signed in as {session.user.email}.</p>
            </ActionForm>
          ) : (
            !loading && (
              <nav aria-label="Accept invitation" className="flex gap-4 underline">
                <Link to={'/login?next=' + encodeURIComponent(path)}>Sign in</Link>
                <Link to={'/register?next=' + encodeURIComponent(path)}>Create account</Link>
              </nav>
            )
          )}
        </div>
      )}
    </AuthLayout>
  );
}
