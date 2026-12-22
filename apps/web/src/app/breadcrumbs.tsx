import { Link as RouterLink, useLocation } from 'react-router';
import MuiBreadcrumbs from '@mui/material/Breadcrumbs';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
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
    <MuiBreadcrumbs
      aria-label="Breadcrumb"
      separator={<ChevronRight size={14} />}
      sx={{ mb: 2, fontSize: '0.875rem' }}
    >
      <Link
        component={RouterLink}
        to="/"
        color="text.secondary"
        aria-label="Dashboard"
        title="Dashboard"
        sx={{ display: 'flex', '&:hover': { color: 'text.primary' } }}
      >
        <House size={16} aria-hidden />
      </Link>
      {crumbs.map((crumb, index) =>
        crumb.to ? (
          <Link
            key={index}
            component={RouterLink}
            to={crumb.to}
            color="text.secondary"
            underline="hover"
          >
            {crumb.label}
          </Link>
        ) : (
          <Typography
            key={index}
            aria-current="page"
            noWrap
            sx={{ maxWidth: 260, fontSize: 'inherit', fontWeight: 500, color: 'text.primary' }}
          >
            {crumb.label}
          </Typography>
        ),
      )}
    </MuiBreadcrumbs>
  );
}
