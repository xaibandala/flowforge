import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck } from 'lucide-react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardHeader from '@mui/material/CardHeader';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import { healthQuery } from './health';

const DEPENDENCY_LABELS: Record<string, string> = { mysql: 'MySQL', redis: 'Redis' };

export function SystemStatusCard() {
  const { data, isPending, isError } = useQuery(healthQuery);

  return (
    <Card>
      <CardHeader
        title="System status"
        subheader="Backend services, checked every 15 seconds."
        slotProps={{
          title: { variant: 'h3', component: 'h2' },
          subheader: { variant: 'body2' },
        }}
        sx={{ pb: 0 }}
      />
      <CardContent>
        {isPending && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          >
            <CircularProgress size={14} aria-hidden /> Checking services…
          </Typography>
        )}
        {isError && (
          <Typography
            variant="body2"
            color="error"
            role="alert"
            sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          >
            <CircleAlert size={16} aria-hidden /> The API is not reachable.
          </Typography>
        )}
        {data && (
          <Box
            component="ul"
            sx={{
              m: 0,
              p: 0,
              listStyle: 'none',
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              '& > li + li': { borderTop: 1, borderColor: 'divider' },
            }}
          >
            <StatusRow label="API" up />
            {Object.entries(data.checks).map(([name, status]) => (
              <StatusRow key={name} label={DEPENDENCY_LABELS[name] ?? name} up={status === 'up'} />
            ))}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

function StatusRow({ label, up }: { label: string; up: boolean }) {
  const Icon = up ? CircleCheck : CircleAlert;
  return (
    <Box
      component="li"
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        px: 2,
        py: 1.5,
        typography: 'body2',
      }}
    >
      <Box component="span" sx={{ fontWeight: 500 }}>
        {label}
      </Box>
      <Box
        component="span"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          color: up ? 'success.main' : 'error.main',
        }}
      >
        <Icon size={16} aria-hidden />
        {up ? 'Operational' : 'Unavailable'}
      </Box>
    </Box>
  );
}
