import { Fragment } from 'react';
import { Link, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, House } from 'lucide-react';
import type { ExecutionDetails } from '@flowforge/shared-types';
import { executionKey } from '@/features/executions/use-live-execution';
import type { Workflow } from '@/features/workflows/types';
import { useWorkspace } from '@/features/workspaces/workspace-provider';

interface Crumb {
  label: string;
  to?: string;
}

const SECTIONS: Record<string, string> = {
  workflows: 'Workflows',
  executions: 'Executions',
  credentials: 'Credentials',
  settings: 'Settings',
};

/**
 * Reads a record the page itself loads. The query never fetches here (enabled: false); it only
 * subscribes to the page's cache entry, so the crumb fills in when the page's data arrives.
 */
function useCachedName<T>(key: unknown[], pick: (data: T) => string | undefined) {
  const query = useQuery<T>({ queryKey: key, enabled: false });
  return query.data ? pick(query.data) : undefined;
}

export function Breadcrumbs() {
  const { pathname } = useLocation();
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? '';
  const [section, id, sub] = pathname.split('/').filter(Boolean);

  const workflowName = useCachedName<{ data: Workflow }>(
    ['workflow', workspace?.id, section === 'workflows' ? id : undefined],
    (data) => data.data.name,
  );
  const execution = useCachedName<{ data: ExecutionDetails }>(
    executionKey(workspaceId, section === 'executions' ? (id ?? null) : null),
    (data) => data.data.workflow.name,
  );

  if (!section || !SECTIONS[section]) return null;

  const crumbs: Crumb[] = [{ label: SECTIONS[section], to: '/' + section }];
  if (section === 'workflows' && id) {
    crumbs.push({ label: workflowName ?? 'Workflow', to: `/workflows/${id}` });
    if (sub === 'edit') crumbs.push({ label: 'Editor' });
  }
  if (section === 'executions' && id) {
    const run = 'Run ' + id.slice(0, 8);
    crumbs.push({ label: execution ? `${execution} · ${run}` : run });
  }
  // The current page is not a link.
  delete crumbs[crumbs.length - 1]!.to;

  return (
    <nav aria-label="Breadcrumb" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <li>
          <Link
            to="/"
            className="flex items-center rounded-sm hover:text-foreground"
            aria-label="Dashboard"
            title="Dashboard"
          >
            <House className="size-4" aria-hidden />
          </Link>
        </li>
        {crumbs.map((crumb, index) => (
          <Fragment key={index}>
            <li aria-hidden className="flex">
              <ChevronRight className="size-3.5" />
            </li>
            <li className="min-w-0">
              {crumb.to ? (
                <Link to={crumb.to} className="hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span
                  aria-current="page"
                  className="block max-w-64 truncate font-medium text-foreground"
                >
                  {crumb.label}
                </span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
