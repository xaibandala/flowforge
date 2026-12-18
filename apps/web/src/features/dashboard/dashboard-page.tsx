import { PageHeader } from '@/components/common/page-header';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { StatsPanel } from './stats-panel';
import { SystemStatusCard } from './system-status-card';

export function DashboardPage() {
  const { workspace } = useWorkspace();
  return (
    <>
      <PageHeader title="Dashboard" description="Overview of your workflows and executions." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        {workspace ? <StatsPanel workspaceId={workspace.id} /> : <div />}
        <SystemStatusCard />
      </div>
    </>
  );
}
