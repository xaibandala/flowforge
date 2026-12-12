import { changePasswordRequestSchema, updateProfileRequestSchema } from '@flowforge/shared-types';
import { ActionForm, Field } from '@/components/common/forms';
import { useAuth } from '@/features/auth/auth-provider';
import { api } from '@/lib/api';

export function ProfileSettings() {
  const { session, reload } = useAuth();
  if (!session) return null;
  return (
    <section aria-label="Profile" className="space-y-5">
      <ActionForm
        title="Your profile"
        action="/api/v1/users/me"
        submitLabel="Save profile"
        onSubmit={async (data) => {
          const parsed = updateProfileRequestSchema.safeParse(Object.fromEntries(data));
          if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
          await api('/users/me', { method: 'PATCH', body: parsed.data });
          await reload();
        }}
      >
        <p className="text-sm text-muted-foreground">
          {session.user.email} · {session.user.emailVerified ? 'Verified' : 'Verification pending'}
        </p>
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
          action="/api/v1/auth/resend-verification"
          submitLabel="Resend verification email"
          onSubmit={async () => {
            await api('/auth/resend-verification', { method: 'POST' });
            return 'Verification email sent. Check your inbox.';
          }}
        >
          <p className="text-sm text-muted-foreground">
            Verify your email to create additional workspaces.
          </p>
        </ActionForm>
      )}
      <ActionForm
        title="Change password"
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
      </ActionForm>
    </section>
  );
}
