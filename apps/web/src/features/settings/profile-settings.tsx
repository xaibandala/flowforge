import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import { changePasswordRequestSchema, updateProfileRequestSchema } from '@flowforge/shared-types';
import { ActionForm, Field } from '@/components/common/forms';
import { useAuth } from '@/features/auth/auth-provider';
import { api } from '@/lib/api';

export function ProfileSettings() {
  const { session, reload } = useAuth();
  if (!session) return null;
  return (
    <Stack spacing={2}>
      <ActionForm
        title="Your profile"
        description={
          <>
            {session.user.email}{' '}
            <Chip
              component="span"
              variant="outlined"
              color={session.user.emailVerified ? 'success' : 'warning'}
              label={session.user.emailVerified ? 'Verified' : 'Verification pending'}
              sx={{ ml: 0.5, height: 20, fontSize: '0.75rem' }}
            />
          </>
        }
        action="/api/v1/users/me"
        submitLabel="Save profile"
        onSubmit={async (data) => {
          const parsed = updateProfileRequestSchema.safeParse(Object.fromEntries(data));
          if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
          await api('/users/me', { method: 'PATCH', body: parsed.data });
          await reload();
        }}
      >
        <Field
          label="Name"
          name="name"
          autoComplete="name"
          defaultValue={session.user.name}
          required
          maxLength={100}
        />
      </ActionForm>
      {!session.user.emailVerified && (
        <ActionForm
          title="Verify your email"
          description="Verify your email to create additional workspaces."
          action="/api/v1/auth/resend-verification"
          submitLabel="Resend verification email"
          onSubmit={async () => {
            await api('/auth/resend-verification', { method: 'POST' });
            return 'Verification email sent. Check your inbox.';
          }}
        />
      )}
      <ActionForm
        title="Change password"
        description="Other sessions are signed out after a change."
        action="/api/v1/users/me/change-password"
        submitLabel="Change password"
        onSubmit={async (data, form) => {
          const parsed = changePasswordRequestSchema.safeParse(Object.fromEntries(data));
          if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
          await api('/users/me/change-password', { method: 'POST', body: parsed.data });
          form.reset();
          return 'Password changed. Other sessions have been signed out.';
        }}
      >
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { sm: 'repeat(2, 1fr)' } }}>
          <Field
            label="Current password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            maxLength={128}
            required
          />
          <Field
            label="New password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            hint="Use 12 to 128 characters."
            required
          />
        </Box>
      </ActionForm>
    </Stack>
  );
}
