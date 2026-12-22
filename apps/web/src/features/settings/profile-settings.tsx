import { changePasswordRequestSchema, updateProfileRequestSchema } from '@flowforge/shared-types';
import { ActionForm, Field } from '@/components/common/forms';
import { useAuth } from '@/features/auth/auth-provider';
import { api } from '@/lib/api';

export function ProfileSettings() {
  const { session, reload } = useAuth();
  if (!session) return null;
  return (
    <div className="space-y-4">
      <ActionForm
        title="Your profile"
        description={
          <>
            {session.user.email}{' '}
            <span
              className={
                'ml-1 rounded px-1.5 py-0.5 text-xs font-medium ' +
                (session.user.emailVerified
                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
                  : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200')
              }
            >
              {session.user.emailVerified ? 'Verified' : 'Verification pending'}
            </span>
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
        <div className="grid gap-4 sm:grid-cols-2">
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
        </div>
      </ActionForm>
    </div>
  );
}
