import {
  Activity,
  KeyRound,
  LayoutDashboard,
  type LucideIcon,
  Settings,
  Workflow,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/features/auth/auth-provider';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { cn } from '@/lib/utils';

interface NavItem {
  label: string;
  icon: LucideIcon;
  to?: string;
  /** Roadmap phase that adds the page; the item is shown disabled until then. */
  phase?: number;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/' },
  { label: 'Workflows', icon: Workflow, to: '/workflows' },
  { label: 'Executions', icon: Activity, to: '/executions' },
  { label: 'Credentials', icon: KeyRound, to: '/credentials' },
  { label: 'Settings', icon: Settings, to: '/settings' },
];

export function AppShell() {
  const { session, signOut } = useAuth();
  const { workspace, select } = useWorkspace();
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  return (
    <div className="flex min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-4"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-sidebar md:flex">
        <div className="flex h-14 items-center gap-2 border-b px-5">
          <img src="/favicon.svg" alt="" className="size-6" />
          <span className="font-semibold tracking-tight">FlowForge</span>
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1 p-3">
          {NAV_ITEMS.map((item) => (
            <NavEntry key={item.label} item={item} />
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 md:px-8">
          <span className="font-semibold md:hidden">FlowForge</span>
          <label className="flex items-center gap-2 text-sm">
            <span className="sr-only">Active workspace</span>
            <select
              value={workspace?.id ?? ''}
              onChange={(event) => select(event.target.value)}
              className="min-h-12 max-w-52 rounded-md border bg-background px-2"
            >
              {session?.workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-3">
            <Link to="/settings" className="inline-flex min-h-12 items-center text-sm underline">
              Settings
            </Link>
            <button
              type="button"
              disabled={signingOut}
              className="min-h-12 rounded-md border px-3 text-sm"
              onClick={() => {
                setSigningOut(true);
                void signOut()
                  .catch(() => setLogoutError('Could not sign out. Try again.'))
                  .finally(() => setSigningOut(false));
              }}
            >
              {signingOut ? 'Signing out...' : 'Sign out'}
            </button>
          </div>
          <ThemeToggle />
        </header>
        {logoutError && (
          <p role="alert" className="px-4 text-destructive">
            {logoutError}
          </p>
        )}
        {!session?.user.emailVerified && (
          <p className="border-b bg-accent px-4 py-3 text-sm">
            Check your inbox to verify your email.{' '}
            <Link to="/settings" className="underline">
              Resend verification
            </Link>
          </p>
        )}
        <nav aria-label="Mobile" className="flex gap-4 border-b px-4 py-2 text-sm md:hidden">
          <Link to="/" className="min-h-12 content-center">
            Dashboard
          </Link>
          <Link to="/settings" className="min-h-12 content-center">
            Settings
          </Link>
          <Link to="/workflows" className="min-h-12 content-center">
            Workflows
          </Link>
        </nav>
        <main id="main-content" className="flex-1 px-4 py-6 md:px-8 md:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

const itemClass = 'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium';

function NavEntry({ item }: { item: NavItem }) {
  const Icon = item.icon;

  if (!item.to) {
    return (
      <span
        className={cn(itemClass, 'cursor-not-allowed text-muted-foreground/60')}
        aria-disabled="true"
        title={`Available from roadmap phase ${item.phase}`}
      >
        <Icon className="size-4" aria-hidden />
        {item.label}
        <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">Soon</span>
      </span>
    );
  }

  return (
    <NavLink
      to={item.to}
      end
      className={({ isActive }) =>
        cn(
          itemClass,
          'transition-colors',
          isActive
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        )
      }
    >
      <Icon className="size-4" aria-hidden />
      {item.label}
    </NavLink>
  );
}
