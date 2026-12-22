import Box from '@mui/material/Box';
import { PageHeader } from '@/components/common/page-header';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { StatsPanel } from './stats-panel';
import { SystemStatusCard } from './system-status-card';

export function DashboardPage() {
  const { workspace } = useWorkspace();
  return (
    <>
      <PageHeader title="Dashboard" description="Overview of your workflows and executions." />
      <Box
        sx={{
          display: 'grid',
          gap: 3,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 1fr) 20rem' },
          alignItems: 'start',
        }}
      >
        {workspace ? <StatsPanel workspaceId={workspace.id} /> : <div />}
        <SystemStatusCard />
      </Box>
    </>
  );
}
