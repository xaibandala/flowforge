import { useEffect, useRef } from 'react';
import type { ExecutionLogItem, WorkflowGraph } from '@flowforge/shared-types';

const levelClass: Record<ExecutionLogItem['level'], string> = {
  DEBUG: 'text-muted-foreground',
  INFO: '',
  WARN: 'text-amber-700 dark:text-amber-400',
  ERROR: 'text-destructive',
};

/** Execution logs, newest at the bottom; follows new lines while scrolled to the end. */
export function LogList({
  logs,
  graph,
  className = '',
}: {
  logs: ExecutionLogItem[];
  graph?: WorkflowGraph;
  className?: string;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const element = list.current;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 80)
      element.scrollTop = element.scrollHeight;
  }, [logs.length]);
  if (!logs.length) return <p className="text-sm text-muted-foreground">No logs yet.</p>;
  const nameOf = (nodeId: string | null) =>
    nodeId ? (graph?.nodes.find((node) => node.id === nodeId)?.name ?? nodeId) : null;
  return (
    <ol
      ref={list}
      aria-label="Logs"
      aria-live="polite"
      className={`overflow-y-auto rounded bg-muted p-2 font-mono text-xs ${className}`}
    >
      {logs.map((log) => (
        <li key={log.id} className={levelClass[log.level]}>
          <time dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleTimeString()}</time>{' '}
          {log.level}
          {log.nodeId && ` [${nameOf(log.nodeId)}]`} {log.message}
        </li>
      ))}
    </ol>
  );
}
