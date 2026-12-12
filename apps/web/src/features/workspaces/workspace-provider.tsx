import { createContext, useContext, useState, type ReactNode } from 'react';
import { type WorkspaceSummary } from '@flowforge/shared-types';
import { useAuth } from '@/features/auth/auth-provider';

const WorkspaceContext = createContext<{
  workspace: WorkspaceSummary | undefined;
  select: (id: string) => void;
} | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [selectedId, setSelectedId] = useState(() => {
    try {
      return localStorage.getItem('flowforge-workspace');
    } catch {
      return null;
    }
  });
  const workspace =
    session?.workspaces.find((item) => item.id === selectedId) ?? session?.workspaces[0];
  function select(id: string) {
    setSelectedId(id);
    try {
      localStorage.setItem('flowforge-workspace', id);
    } catch {
      /* Selection still works in memory. */
    }
  }
  return <WorkspaceContext value={{ workspace, select }}>{children}</WorkspaceContext>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('WorkspaceProvider is missing');
  return context;
}
