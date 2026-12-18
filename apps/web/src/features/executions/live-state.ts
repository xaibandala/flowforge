import type {
  ExecutionDetails,
  ExecutionLogEvent,
  ExecutionLogItem,
  ExecutionUpdatedEvent,
  NodeUpdatedEvent,
} from '@flowforge/shared-types';

/**
 * Applies a socket event to the E2 snapshot. Events at or below the snapshot's `eventSeq`
 * are already included in it and ignored (R11), so loading E2 and then applying later
 * events, in any order and with duplicates, always gives the current state.
 */
export function applyExecutionEvent(
  details: ExecutionDetails,
  event: ExecutionUpdatedEvent | NodeUpdatedEvent,
): ExecutionDetails {
  if (event.executionId !== details.id || event.seq <= details.eventSeq) return details;
  if ('nodeId' in event) {
    const existing = details.nodes.find((node) => node.nodeId === event.nodeId);
    const node = {
      nodeId: event.nodeId,
      nodeType:
        existing?.nodeType ??
        details.graph.nodes.find((item) => item.id === event.nodeId)?.type ??
        'unknown',
      outputBranch: existing?.outputBranch ?? null,
      outputTruncated: existing?.outputTruncated ?? false,
      error: existing?.error ?? null,
      startedAt: existing?.startedAt ?? null,
      finishedAt: existing?.finishedAt ?? null,
      status: event.status,
      attempt: event.attempt,
      durationMs: event.durationMs ?? existing?.durationMs ?? null,
      outputPreview: event.outputPreview ?? existing?.outputPreview ?? null,
    };
    return {
      ...details,
      eventSeq: event.seq,
      nodes: existing
        ? details.nodes.map((item) => (item.nodeId === event.nodeId ? node : item))
        : [...details.nodes, node],
    };
  }
  return {
    ...details,
    eventSeq: event.seq,
    status: event.status,
    startedAt: event.startedAt ?? details.startedAt,
    finishedAt: event.finishedAt ?? details.finishedAt,
  };
}

/** Adds a live log line unless the list already has it (same seq). */
export function appendLiveLog(
  logs: (ExecutionLogItem & { seq?: number })[],
  event: ExecutionLogEvent,
): (ExecutionLogItem & { seq?: number })[] {
  if (logs.some((log) => log.seq === event.seq)) return logs;
  return [
    ...logs,
    {
      id: `live-${event.seq}`,
      seq: event.seq,
      nodeId: event.nodeId ?? null,
      level: event.level.toUpperCase() as ExecutionLogItem['level'],
      message: event.message,
      data: null,
      createdAt: event.createdAt,
    },
  ].slice(-500);
}
