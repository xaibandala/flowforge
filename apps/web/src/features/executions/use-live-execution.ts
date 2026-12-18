import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CursorPage,
  type ExecutionDetails,
  type ExecutionLogEvent,
  type ExecutionLogItem,
  type ExecutionUpdatedEvent,
  FINISHED_EXECUTION_STATUSES,
  type NodeUpdatedEvent,
} from '@flowforge/shared-types';
import { api } from '@/lib/api';
import { useSocket, useSocketConnected } from '@/lib/realtime';
import { appendLiveLog, applyExecutionEvent } from './live-state';

type LiveLog = ExecutionLogItem & { seq?: number };

/** Polling used only while the socket is down. */
export const FALLBACK_POLL_MS = 5000;

export const executionKey = (workspaceId: string, executionId: string | null) => [
  'execution',
  workspaceId,
  executionId,
];

/**
 * E2 snapshot kept current by socket events. On every (re)connect the room is joined again
 * and the snapshot reloaded, so a run that finished while offline shows its final state.
 */
export function useLiveExecution(workspaceId: string, executionId: string | null) {
  const queries = useQueryClient();
  const socket = useSocket();
  const connected = useSocketConnected();
  const key = executionKey(workspaceId, executionId);
  const base = `/workspaces/${workspaceId}/executions/${executionId}`;
  // Logs belong to one execution; switching runs starts from an empty list.
  const [logState, setLogState] = useState<{ id: string | null; logs: LiveLog[] }>({
    id: executionId,
    logs: [],
  });
  const logs = logState.id === executionId ? logState.logs : [];
  const setLogs = (update: (current: LiveLog[]) => LiveLog[]) =>
    setLogState((state) => ({
      id: executionId,
      logs: update(state.id === executionId ? state.logs : []),
    }));

  const execution = useQuery({
    queryKey: key,
    queryFn: () => api<{ data: ExecutionDetails }>(base),
    enabled: !!executionId,
    refetchInterval: (query) => {
      const status = query.state.data?.data.status;
      if (connected || (status && FINISHED_EXECUTION_STATUSES.includes(status))) return false;
      return FALLBACK_POLL_MS;
    },
  });

  useEffect(() => {
    if (!executionId) return;
    let active = true;
    const loadLogs = () =>
      api<CursorPage<ExecutionLogItem>>(`${base}/logs?limit=100`).then(
        (page) => {
          if (active) setLogs((live) => [...page.data, ...live.filter((log) => log.seq)]);
        },
        () => undefined,
      );
    const join = () => {
      socket.emit('execution:join', { workspaceId, executionId }, () => {
        void queries.invalidateQueries({ queryKey: key });
      });
    };
    const update = (event: ExecutionUpdatedEvent | NodeUpdatedEvent) => {
      if (event.executionId !== executionId) return;
      queries.setQueryData<{ data: ExecutionDetails }>(key, (current) =>
        current ? { data: applyExecutionEvent(current.data, event) } : current,
      );
      // The final event lacks errors and totals: load the finished run once.
      if ('finishedAt' in event && event.finishedAt) {
        void queries.invalidateQueries({ queryKey: key });
        void queries.invalidateQueries({ queryKey: ['executions', workspaceId] });
      }
    };
    const log = (event: ExecutionLogEvent) => {
      if (event.executionId === executionId) setLogs((current) => appendLiveLog(current, event));
    };
    socket.on('connect', join);
    socket.on('execution:updated', update);
    socket.on('node:updated', update);
    socket.on('execution:log', log);
    if (socket.connected) join();
    void loadLogs();
    return () => {
      active = false;
      socket.off('connect', join);
      socket.off('execution:updated', update);
      socket.off('node:updated', update);
      socket.off('execution:log', log);
      if (socket.connected) socket.emit('execution:leave', { executionId });
    };
    // `key` and `base` derive from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, queries, workspaceId, executionId]);

  return { execution, logs, connected };
}

/**
 * Workspace room: keeps execution lists and stats fresh while a page shows them.
 * Updates are batched to at most one refetch a second.
 */
export function useWorkspaceLive(workspaceId: string | undefined) {
  const queries = useQueryClient();
  const socket = useSocket();
  useEffect(() => {
    if (!workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const join = () => socket.emit('workspace:join', { workspaceId }, () => undefined);
    const changed = (event: ExecutionUpdatedEvent) => {
      if (event.workspaceId !== workspaceId || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void queries.invalidateQueries({ queryKey: ['executions', workspaceId] });
        void queries.invalidateQueries({ queryKey: ['stats', workspaceId] });
      }, 1000);
    };
    socket.on('connect', join);
    socket.on('execution:updated', changed);
    if (socket.connected) join();
    return () => {
      clearTimeout(timer);
      socket.off('connect', join);
      socket.off('execution:updated', changed);
    };
  }, [socket, queries, workspaceId]);
}
