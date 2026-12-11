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
  { label: 'Workflows', icon: Workflow, phase: 3 },
  { label: 'Executions', icon: Activity, phase: 8 },
  { label: 'Credentials', icon: KeyRound, phase: 12 },
  { label: 'Settings', icon: Settings, phase: 2 },
];

export function AppShell() {
  return (
    <div className="flex min-h-screen">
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
        <header className="flex h-14 items-center justify-between border-b px-4 md:px-8">
          <span className="font-semibold md:hidden">FlowForge</span>
          <span className="hidden text-sm text-muted-foreground md:inline">Personal workspace</span>
          <ThemeToggle />
        </header>
        <main className="flex-1 px-4 py-6 md:px-8 md:py-8">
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
