import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { buttonVariants } from '@/components/ui/button';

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
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-sm font-medium text-primary">{notFound ? '404' : 'Error'}</p>
      <h1 className="text-2xl font-semibold tracking-tight">
        {notFound ? 'Page not found' : 'Something went wrong'}
      </h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {notFound
          ? 'The page you are looking for does not exist or has moved.'
          : 'An unexpected error occurred. Try again, or go back to the dashboard.'}
      </p>
      <Link to="/" className={buttonVariants({ variant: 'outline', className: 'mt-2' })}>
        Back to dashboard
      </Link>
    </div>
  );
}
