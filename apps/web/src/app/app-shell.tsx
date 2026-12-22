import {
  Activity,
  ChevronsUpDown,
  KeyRound,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Settings,
  Workflow,
} from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { Breadcrumbs } from './breadcrumbs';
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
        <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4 md:px-8">
          <img src="/favicon.svg" alt="" className="size-6 md:hidden" />
          <label className="relative flex min-w-0 items-center">
            <span className="sr-only">Active workspace</span>
            <select
              value={workspace?.id ?? ''}
              onChange={(event) => select(event.target.value)}
              className="workspace-select h-9 max-w-56 min-w-0 cursor-pointer truncate rounded-md border bg-background py-1 pr-8 pl-3 text-sm font-medium shadow-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {session?.workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <ChevronsUpDown
              className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"
              aria-hidden
            />
          </label>
          <div className="ml-auto flex items-center gap-2">
            {session && (
              <span
                className="hidden max-w-56 truncate text-sm text-muted-foreground sm:inline"
                title={session.user.email}
              >
                {session.user.name || session.user.email}
              </span>
            )}
            <ThemeToggle />
            <Button
              variant="outline"
              size="sm"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true);
                void signOut()
                  .catch(() => setLogoutError('Could not sign out. Try again.'))
                  .finally(() => setSigningOut(false));
              }}
            >
              <LogOut aria-hidden />
              <span className="hidden sm:inline">{signingOut ? 'Signing out...' : 'Sign out'}</span>
              <span className="sr-only sm:hidden">Sign out</span>
            </Button>
          </div>
        </header>
        {logoutError && (
          <p role="alert" className="px-4 py-2 text-sm text-destructive md:px-8">
            {logoutError}
          </p>
        )}
        {!session?.user.emailVerified && (
          <p className="border-b bg-accent px-4 py-3 text-sm md:px-8">
            Check your inbox to verify your email.{' '}
            <Link to="/settings" className="underline">
              Resend verification
            </Link>
          </p>
        )}
        <nav
          aria-label="Mobile"
          className="flex gap-1 overflow-x-auto border-b px-2 py-2 md:hidden"
        >
          {NAV_ITEMS.map((item) => (
            <NavEntry key={item.label} item={item} />
          ))}
        </nav>
        <main id="main-content" className="flex-1 px-4 py-6 md:px-8 md:py-8">
          <Breadcrumbs />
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
