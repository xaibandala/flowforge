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
import { AppLoading } from '@/components/app-loading';
import { ThemeToggle } from '@/components/theme/theme-toggle';

const linkClass = 'font-medium text-primary underline-offset-4 hover:underline';

const PREVIEW_NODES = [
  { label: 'Webhook received', detail: 'POST /orders', tone: 'bg-sky-400' },
  { label: 'Transform data', detail: 'Pick total and email', tone: 'bg-violet-400' },
  { label: 'Send email', detail: 'Order confirmation', tone: 'bg-emerald-400' },
];

/** Decorative product panel beside the auth forms on wide screens. */
function AuthShowcase() {
  return (
    <div className="relative hidden overflow-hidden bg-primary p-10 text-primary-foreground lg:flex lg:flex-col lg:justify-between">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(255,255,255,0.18),transparent_45%),radial-gradient(circle_at_80%_80%,rgba(255,255,255,0.12),transparent_40%)]"
      />
      <Link to="/" className="relative flex items-center gap-2 text-lg font-semibold">
        <span className="rounded-lg bg-white/15 p-1.5">
          <img src="/favicon.svg" alt="" className="size-6" />
        </span>
        FlowForge
      </Link>
      <div className="relative space-y-8">
        <div className="space-y-3">
          <p className="text-3xl leading-tight font-semibold tracking-tight">
            Automate the busywork.
            <br />
            Watch every step run.
          </p>
          <p className="max-w-md text-primary-foreground/80">
            Connect webhooks, schedules, HTTP requests and email on a visual canvas, then follow
            each run live.
          </p>
        </div>
        <ol aria-hidden className="max-w-sm space-y-3">
          {PREVIEW_NODES.map((node, index) => (
            <li key={node.label} className="relative">
              <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur">
                <span className={'size-2.5 rounded-full ' + node.tone} />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{node.label}</p>
                  <p className="text-xs text-primary-foreground/70">{node.detail}</p>
                </div>
                <span className="ml-auto rounded-full bg-white/15 px-2 py-0.5 text-[11px]">
                  Success
                </span>
              </div>
              {index < PREVIEW_NODES.length - 1 && (
                <span className="ml-[1.3rem] block h-3 w-px bg-white/30" />
              )}
            </li>
          ))}
        </ol>
      </div>
      <p className="relative text-sm text-primary-foreground/70">
        Signed webhooks · Cron schedules · Encrypted credentials
      </p>
    </div>
  );
}

export function RequireAuth() {
  const { session, loading, error } = useAuth();
  const location = useLocation();
  if (loading) return <AppLoading />;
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

export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <AuthShowcase />
      <main className="relative flex flex-col px-6 py-8 sm:px-10">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2 font-semibold lg:invisible">
            <img src="/favicon.svg" alt="" className="size-7" />
            FlowForge
          </Link>
          <ThemeToggle />
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center space-y-6 py-10">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          {children}
        </div>
      </main>
    </div>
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
  if (loading) return <AppLoading />;
  if (session) return <Navigate to={next} replace />;
  const title = register ? 'Create your account' : 'Welcome back';
  // The `admin` alias from the dev seeder only works against a development API.
  const allowLocalAdmin = !register && import.meta.env.DEV;
  return (
    <AuthLayout
      title={title}
      description={
        register
          ? 'Start building workflows in a few minutes.'
          : 'Sign in to your FlowForge workspace.'
      }
    >
      <ActionForm
        plain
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
        {!register && (
          <div className="-mt-2 text-right text-sm">
            <Link to="/forgot-password" className={linkClass}>
              Forgot password?
            </Link>
          </div>
        )}
      </ActionForm>
      <nav aria-label="Account" className="text-center text-sm text-muted-foreground">
        {register ? 'Already have an account? ' : "Don't have an account? "}
        <Link
          to={(register ? '/login' : '/register') + '?next=' + encodeURIComponent(String(next))}
          className={linkClass}
        >
          {register ? 'Sign in' : 'Create an account'}
        </Link>
      </nav>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  return (
    <AuthLayout
      title="Reset your password"
      description="Enter your email and we will send you a link to choose a new password."
    >
      <ActionForm
        plain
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
      <p className="text-center text-sm">
        <Link to="/login" className={linkClass}>
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return (
    <AuthLayout
      title="Choose a new password"
      description="Pick a password you do not use on any other site."
    >
      {!params.get('token') ? (
        <p role="alert">This link is incomplete. Request a new reset link.</p>
      ) : (
        <ActionForm
          plain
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
      <p className="text-center text-sm">
        <Link to="/forgot-password" className={linkClass}>
          Request a new link
        </Link>
      </p>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { session, reload } = useAuth();
  return (
    <AuthLayout title="Verify your email" description="One click and your account is ready.">
      {!params.get('token') ? (
        <p role="alert">This verification link is incomplete.</p>
      ) : (
        <ActionForm
          plain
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
      <p className="text-center text-sm">
        <Link to="/" className={linkClass}>
          Continue to FlowForge
        </Link>
      </p>
    </AuthLayout>
  );
}
