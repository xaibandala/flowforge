import { isRouteErrorResponse, Link as RouterLink, useRouteError } from 'react-router';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

/** Error boundary for routes: unknown URLs and errors thrown while rendering. */
export function RouteError() {
  const error = useRouteError();
  return <ErrorView notFound={isRouteErrorResponse(error) && error.status === 404} />;
}

/** Catch-all route for URLs inside the app shell that match no page. */
export function NotFoundPage() {
  return <ErrorView notFound />;
}

function ErrorView({ notFound }: { notFound: boolean }) {
  return (
    <Stack
      spacing={1.5}
      sx={{
        minHeight: '60vh',
        alignItems: 'center',
        justifyContent: 'center',
        p: 4,
        textAlign: 'center',
      }}
    >
      <Typography variant="body2" color="primary" sx={{ fontWeight: 500 }}>
        {notFound ? '404' : 'Error'}
      </Typography>
      <Typography variant="h1">{notFound ? 'Page not found' : 'Something went wrong'}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 448 }}>
        {notFound
          ? 'The page you are looking for does not exist or has moved.'
          : 'An unexpected error occurred. Try again, or go back to the dashboard.'}
      </Typography>
      <Button component={RouterLink} to="/" variant="outlined" sx={{ mt: 1 }}>
        Back to dashboard
      </Button>
    </Stack>
  );
}
