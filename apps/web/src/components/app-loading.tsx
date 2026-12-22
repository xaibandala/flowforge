import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

/** Full-screen loading state shown while the app restores the session. */
export function AppLoading({ label = 'Restoring your session...' }: { label?: string }) {
  return (
    <Stack
      role="status"
      spacing={2}
      sx={{ minHeight: '100vh', alignItems: 'center', justifyContent: 'center' }}
    >
      <img src="/favicon.svg" alt="" width={40} height={40} />
      <Typography sx={{ fontWeight: 600 }}>FlowForge</Typography>
      <CircularProgress size={22} aria-hidden />
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
}
