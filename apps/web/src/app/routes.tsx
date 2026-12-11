import type { RouteObject } from 'react-router';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { AppShell } from './app-shell';
import { NotFoundPage, RouteError } from './route-error';

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
