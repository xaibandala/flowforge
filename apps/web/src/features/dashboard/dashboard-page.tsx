import { PageHeader } from '@/components/common/page-header';
import { SystemStatusCard } from './system-status-card';

export function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description="Overview of your workflows and executions." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="flex h-full min-h-48 flex-col items-center justify-center rounded-xl border border-dashed p-8 text-center">
            <p className="font-medium">No workflows yet</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Workflow statistics appear here once workflows can be created and run.
            </p>
          </div>
        </div>
        <SystemStatusCard />
      </div>
    </>
  );
}
