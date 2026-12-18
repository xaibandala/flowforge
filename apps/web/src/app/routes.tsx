import type { RouteObject } from 'react-router';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import {
  ForgotPasswordPage,
  RequireAuth,
  ResetPasswordPage,
  SignInPage,
  VerifyEmailPage,
} from '@/features/auth/auth-pages';
import { InvitationPage } from '@/features/workspaces/invitation-page';
import { WorkspaceProvider } from '@/features/workspaces/workspace-provider';
import { AppShell } from './app-shell';
import { NotFoundPage, RouteError } from './route-error';

export const routes: RouteObject[] = [
  { path: '/login', element: <SignInPage /> },
  { path: '/register', element: <SignInPage register /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/invitations/:token', element: <InvitationPage /> },
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      {
        element: (
          <WorkspaceProvider>
            <AppShell />
          </WorkspaceProvider>
        ),
        children: [
          { index: true, element: <DashboardPage /> },
          {
            path: 'workflows',
            lazy: async () => ({
              Component: (await import('@/features/workflows/workflows-page')).WorkflowsPage,
            }),
          },
          {
            path: 'workflows/:workflowId/edit',
            lazy: async () => ({
              Component: (await import('@/features/editor/editor-page')).EditorPage,
            }),
          },
          {
            path: 'workflows/:workflowId',
            lazy: async () => ({
              Component: (await import('@/features/workflows/workflow-detail-page'))
                .WorkflowDetailPage,
            }),
          },
          {
            path: 'executions',
            lazy: async () => ({
              Component: (await import('@/features/executions/executions-page')).ExecutionsPage,
            }),
          },
          {
            path: 'executions/:executionId',
            lazy: async () => ({
              Component: (await import('@/features/executions/execution-details-page'))
                .ExecutionDetailsPage,
            }),
          },
          {
            path: 'credentials',
            lazy: async () => ({
              Component: (await import('@/features/credentials/credentials-page')).CredentialsPage,
            }),
          },
          {
            path: 'settings',
            lazy: async () => ({
              Component: (await import('@/features/settings/settings-page')).SettingsPage,
            }),
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];
