import { useEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ExecutionLogItem, WorkflowGraph } from '@flowforge/shared-types';

const levelColor: Record<ExecutionLogItem['level'], string | undefined> = {
  DEBUG: 'text.secondary',
  INFO: undefined,
  WARN: 'warning.main',
  ERROR: 'error.main',
};

/** Execution logs, newest at the bottom; follows new lines while scrolled to the end. */
export function LogList({
  logs,
  graph,
  maxHeight,
}: {
  logs: ExecutionLogItem[];
  graph?: WorkflowGraph;
  /** Height after which the list scrolls (any CSS length). */
  maxHeight?: string;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const element = list.current;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 80)
      element.scrollTop = element.scrollHeight;
  }, [logs.length]);
  if (!logs.length)
    return (
      <Typography variant="body2" color="text.secondary">
        No logs yet.
      </Typography>
    );
  const nameOf = (nodeId: string | null) =>
    nodeId ? (graph?.nodes.find((node) => node.id === nodeId)?.name ?? nodeId) : null;
  return (
    <Box
      component="ol"
      ref={list}
      aria-label="Logs"
      aria-live="polite"
      sx={{
        m: 0,
        p: 1,
        listStyle: 'none',
        overflowY: 'auto',
        maxHeight,
        borderRadius: 1,
        bgcolor: 'action.hover',
        fontFamily: 'monospace',
        fontSize: '0.75rem',
      }}
    >
      {logs.map((log) => (
        <Box component="li" key={log.id} sx={{ color: levelColor[log.level] }}>
          <time dateTime={log.createdAt}>{new Date(log.createdAt).toLocaleTimeString()}</time>{' '}
          {log.level}
          {log.nodeId && ` [${nameOf(log.nodeId)}]`} {log.message}
        </Box>
      ))}
    </Box>
  );
}
