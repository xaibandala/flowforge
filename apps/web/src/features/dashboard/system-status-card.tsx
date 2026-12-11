import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { healthQuery } from './health';

const DEPENDENCY_LABELS: Record<string, string> = { mysql: 'MySQL', redis: 'Redis' };

export function SystemStatusCard() {
  const { data, isPending, isError } = useQuery(healthQuery);

  return (
    <Card>
      <CardHeader>
        <CardTitle>System status</CardTitle>
        <CardDescription>Backend services, checked every 15 seconds.</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking services…
          </p>
        )}
        {isError && (
          <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
            <CircleAlert className="size-4" aria-hidden /> The API is not reachable.
          </p>
        )}
        {data && (
          <ul className="divide-y rounded-lg border">
            <StatusRow label="API" up />
            {Object.entries(data.checks).map(([name, status]) => (
              <StatusRow key={name} label={DEPENDENCY_LABELS[name] ?? name} up={status === 'up'} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function StatusRow({ label, up }: { label: string; up: boolean }) {
  const Icon = up ? CircleCheck : CircleAlert;
  return (
    <li className="flex items-center justify-between px-4 py-3 text-sm">
      <span className="font-medium">{label}</span>
      <span className={cn('flex items-center gap-1.5', up ? 'text-success' : 'text-destructive')}>
        <Icon className="size-4" aria-hidden />
        {up ? 'Operational' : 'Unavailable'}
      </span>
    </li>
  );
}
