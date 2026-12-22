import {
  Link as RouterLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
  type To,
} from 'react-router';
import { type ReactNode } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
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

const PREVIEW_NODES = [
  { label: 'Webhook received', detail: 'POST /orders', tone: '#e50914' },
  { label: 'Transform data', detail: 'Pick total and email', tone: '#f5c518' },
  { label: 'Send email', detail: 'Order confirmation', tone: '#46d369' },
];

/** A link to a route, styled as a primary text link. */
function TextLink({ to, children }: { to: To; children: ReactNode }) {
  return (
    <Link component={RouterLink} to={to} underline="hover" sx={{ fontWeight: 500 }}>
      {children}
    </Link>
  );
}

/** Centred small text below an auth form, holding a link. */
function AuthFooter({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" sx={{ textAlign: 'center' }}>
      {children}
    </Typography>
  );
}

const glass = 'rgba(255,255,255,0.15)';

/** Decorative product panel beside the auth forms on wide screens. */
function AuthShowcase() {
  return (
    <Box
      sx={{
        position: 'relative',
        display: { xs: 'none', lg: 'flex' },
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'hidden',
        p: 5,
        bgcolor: '#141414',
        color: '#ffffff',
      }}
    >
      <Box
        aria-hidden
        sx={{
          pointerEvents: 'none',
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse at 15% 0%, rgba(229,9,20,0.55), transparent 55%), radial-gradient(ellipse at 100% 100%, rgba(229,9,20,0.35), transparent 50%), linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,0.6))',
        }}
      />
      <Link
        component={RouterLink}
        to="/"
        color="inherit"
        underline="none"
        sx={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          fontSize: '1.125rem',
          fontWeight: 600,
        }}
      >
        <Box component="span" sx={{ display: 'flex', borderRadius: 2, bgcolor: glass, p: 0.75 }}>
          <img src="/favicon.svg" alt="" width={24} height={24} />
        </Box>
        FlowForge
      </Link>
      <Stack spacing={4} sx={{ position: 'relative' }}>
        <Stack spacing={1.5}>
          <Typography
            sx={{
              fontSize: '1.875rem',
              lineHeight: 1.25,
              fontWeight: 600,
              letterSpacing: '-0.02em',
            }}
          >
            Automate the busywork.
            <br />
            Watch every step run.
          </Typography>
          <Typography sx={{ maxWidth: 448, opacity: 0.8 }}>
            Connect webhooks, schedules, HTTP requests and email on a visual canvas, then follow
            each run live.
          </Typography>
        </Stack>
        <Box component="ol" aria-hidden sx={{ maxWidth: 384, m: 0, p: 0, listStyle: 'none' }}>
          {PREVIEW_NODES.map((node, index) => (
            <li key={node.label}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  borderRadius: 3,
                  border: '1px solid ' + glass,
                  bgcolor: 'rgba(255,255,255,0.1)',
                  backdropFilter: 'blur(8px)',
                  px: 2,
                  py: 1.5,
                }}
              >
                <Box
                  component="span"
                  sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: node.tone }}
                />
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {node.label}
                  </Typography>
                  <Typography variant="caption" component="p" sx={{ opacity: 0.7 }}>
                    {node.detail}
                  </Typography>
                </Box>
                <Box
                  component="span"
                  sx={{
                    ml: 'auto',
                    borderRadius: 999,
                    bgcolor: glass,
                    px: 1,
                    py: 0.25,
                    fontSize: 11,
                  }}
                >
                  Success
                </Box>
              </Box>
              {index < PREVIEW_NODES.length - 1 && (
                <Box
                  component="span"
                  sx={{
                    display: 'block',
                    ml: '1.3rem',
                    height: 12,
                    width: '1px',
                    bgcolor: 'rgba(255,255,255,0.3)',
                  }}
                />
              )}
            </li>
          ))}
        </Box>
      </Stack>
      <Typography variant="body2" sx={{ position: 'relative', opacity: 0.7 }}>
        Signed webhooks · Cron schedules · Encrypted credentials
      </Typography>
    </Box>
  );
}

export function RequireAuth() {
  const { session, loading, error } = useAuth();
  const location = useLocation();
  if (loading) return <AppLoading />;
  if (error)
    return (
      <Box role="alert" sx={{ p: 4 }}>
        {error}
      </Box>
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
    <Box
      sx={{
        display: 'grid',
        minHeight: '100vh',
        gridTemplateColumns: { lg: '1fr 1fr' },
        bgcolor: 'background.default',
      }}
    >
      <AuthShowcase />
      <Box
        component="main"
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          px: { xs: 3, sm: 5 },
          py: 4,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Link
            component={RouterLink}
            to="/"
            color="inherit"
            underline="none"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              fontWeight: 600,
              visibility: { lg: 'hidden' },
            }}
          >
            <img src="/favicon.svg" alt="" width={28} height={28} />
            FlowForge
          </Link>
          <ThemeToggle />
        </Box>
        <Stack
          spacing={3}
          sx={{
            mx: 'auto',
            width: '100%',
            maxWidth: 384,
            flex: 1,
            justifyContent: 'center',
            py: 5,
          }}
        >
          <Box>
            <Typography variant="h1">{title}</Typography>
            {description && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                {description}
              </Typography>
            )}
          </Box>
          {children}
        </Stack>
      </Box>
    </Box>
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
          <Typography variant="body2" sx={{ mt: -1.5, textAlign: 'right' }}>
            <TextLink to="/forgot-password">Forgot password?</TextLink>
          </Typography>
        )}
      </ActionForm>
      <Typography
        component="nav"
        aria-label="Account"
        variant="body2"
        color="text.secondary"
        sx={{ textAlign: 'center' }}
      >
        {register ? 'Already have an account? ' : "Don't have an account? "}
        <TextLink
          to={(register ? '/login' : '/register') + '?next=' + encodeURIComponent(String(next))}
        >
          {register ? 'Sign in' : 'Create an account'}
        </TextLink>
      </Typography>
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
      <AuthFooter>
        <TextLink to="/login">Back to sign in</TextLink>
      </AuthFooter>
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
        <Alert severity="error" role="alert">
          This link is incomplete. Request a new reset link.
        </Alert>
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
      <AuthFooter>
        <TextLink to="/forgot-password">Request a new link</TextLink>
      </AuthFooter>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { session, reload } = useAuth();
  return (
    <AuthLayout title="Verify your email" description="One click and your account is ready.">
      {!params.get('token') ? (
        <Alert severity="error" role="alert">
          This verification link is incomplete.
        </Alert>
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
          <Typography variant="body2" color="text.secondary">
            Confirm to finish verifying your email address.
          </Typography>
        </ActionForm>
      )}
      <AuthFooter>
        <TextLink to="/">Continue to FlowForge</TextLink>
      </AuthFooter>
    </AuthLayout>
  );
}
