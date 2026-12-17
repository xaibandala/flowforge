import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
  type To,
} from 'react-router';
import { type ReactNode } from 'react';
import {
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
} from '@flowforge/shared-types';
import { api } from '@/lib/api';
import { ActionForm, Field } from '@/components/common/forms';
import { useAuth } from './auth-provider';

export function RequireAuth() {
  const { session, loading, error } = useAuth();
  const location = useLocation();
  if (loading)
    return (
      <p role="status" className="p-8">
        Restoring your session...
      </p>
    );
  if (error)
    return (
      <p role="alert" className="p-8">
        {error}
      </p>
    );
  if (!session)
    return (
      <Navigate
        to={'/login?next=' + encodeURIComponent(location.pathname + location.search)}
        replace
      />
    );
  return <Outlet />;
}

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-lg space-y-5 px-4 py-10">
      <Link to="/" className="flex items-center gap-2 font-semibold">
        <img src="/favicon.svg" alt="" className="size-7" />
        FlowForge
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </main>
  );
}

function destination(value: string | null): To {
  return value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

export function SignInPage({ register = false }: { register?: boolean }) {
  const { session, loading, signIn } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = destination(params.get('next'));
  if (loading)
    return (
      <AuthLayout title="FlowForge">
        <p role="status">Restoring your session...</p>
      </AuthLayout>
    );
  if (session) return <Navigate to={next} replace />;
  const title = register ? 'Create your account' : 'Welcome back';
  // The `admin` alias from the dev seeder only works against a development API.
  const allowLocalAdmin = !register && import.meta.env.DEV;
  return (
    <AuthLayout title={title}>
      <ActionForm
        title={register ? 'Sign up' : 'Sign in'}
        action={'/api/v1/auth/' + (register ? 'register' : 'login')}
        submitLabel={register ? 'Create account' : 'Sign in'}
        onSubmit={async (data) => {
          const raw = Object.fromEntries(data);
          const result = register
            ? registerRequestSchema.safeParse(raw)
            : loginRequestSchema.safeParse(raw);
          if (!result.success)
            throw new Error(result.error.issues[0]?.message ?? 'Check your details.');
          await signIn(register ? 'register' : 'login', result.data);
          navigate(next, { replace: true });
        }}
      >
        {register && (
          <Field label="Name" name="name" autoComplete="name" maxLength={100} required />
        )}
        <Field
          label={allowLocalAdmin ? 'Email or local username' : 'Email'}
          name="email"
          type={allowLocalAdmin ? 'text' : 'email'}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={255}
          required
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete={register ? 'new-password' : 'current-password'}
          minLength={register ? 12 : 1}
          maxLength={128}
          hint={register ? 'Use 12 to 128 characters.' : undefined}
          required
        />
      </ActionForm>
      <nav aria-label="Account" className="flex flex-wrap gap-4 text-sm underline">
        <Link
          to={(register ? '/login' : '/register') + '?next=' + encodeURIComponent(String(next))}
        >
          {register ? 'Already have an account? Sign in' : 'Create an account'}
        </Link>
        <Link to="/forgot-password">Forgot password?</Link>
      </nav>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  return (
    <AuthLayout title="Reset your password">
      <ActionForm
        title="Request a reset link"
        action="/api/v1/auth/forgot-password"
        submitLabel="Send reset link"
        onSubmit={async (data) => {
          const parsed = forgotPasswordRequestSchema.safeParse(Object.fromEntries(data));
          if (!parsed.success) throw new Error('Enter a valid email address.');
          await api('/auth/forgot-password', { public: true, method: 'POST', body: parsed.data });
          return 'If an account exists, a reset link has been sent. Check your inbox.';
        }}
      >
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          spellCheck={false}
          maxLength={255}
          required
        />
      </ActionForm>
      <Link to="/login" className="text-sm underline">
        Back to sign in
      </Link>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return (
    <AuthLayout title="Choose a new password">
      {!params.get('token') ? (
        <p role="alert">This link is incomplete. Request a new reset link.</p>
      ) : (
        <ActionForm
          title="New password"
          action="/api/v1/auth/reset-password"
          submitLabel="Reset password"
          onSubmit={async (data) => {
            const parsed = resetPasswordRequestSchema.safeParse({
              token: params.get('token'),
              password: data.get('password'),
            });
            if (!parsed.success)
              throw new Error(parsed.error.issues[0]?.message ?? 'Check your password.');
            await api('/auth/reset-password', { public: true, method: 'POST', body: parsed.data });
            navigate('/login?reset=done', { replace: true });
          }}
        >
          <Field
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            hint="Use 12 to 128 characters."
            required
          />
        </ActionForm>
      )}
      <Link to="/forgot-password" className="text-sm underline">
        Request a new link
      </Link>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { session, reload } = useAuth();
  return (
    <AuthLayout title="Verify your email">
      {!params.get('token') ? (
        <p role="alert">This verification link is incomplete.</p>
      ) : (
        <ActionForm
          title="Confirm your email address"
          action="/api/v1/auth/verify-email"
          submitLabel="Verify email"
          onSubmit={async () => {
            await api('/auth/verify-email', {
              public: true,
              method: 'POST',
              body: { token: params.get('token') },
            });
            if (session) await reload();
            return 'Email verified. You can now create workspaces.';
          }}
        >
          <p className="text-sm text-muted-foreground">
            Confirm to finish verifying your email address.
          </p>
        </ActionForm>
      )}
      <Link to="/" className="text-sm underline">
        Continue to FlowForge
      </Link>
    </AuthLayout>
  );
}
