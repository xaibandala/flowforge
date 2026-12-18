import type { ExecutionDetails } from '@flowforge/shared-types';
import { describe, expect, it } from 'vitest';
import { appendLiveLog, applyExecutionEvent } from './live-state';

const snapshot = {
  id: 'ex1',
  status: 'RUNNING',
  eventSeq: 3,
  startedAt: '2026-12-18T00:00:00.000Z',
  finishedAt: null,
  graph: { nodes: [{ id: 'a', type: 'logMessage' }] },
  nodes: [],
} as unknown as ExecutionDetails;

describe('applyExecutionEvent', () => {
  it('ignores events already in the snapshot or for another run', () => {
    expect(
      applyExecutionEvent(snapshot, { executionId: 'ex1', status: 'SUCCESS', seq: 3 } as never),
    ).toBe(snapshot);
    expect(
      applyExecutionEvent(snapshot, { executionId: 'ex2', status: 'SUCCESS', seq: 9 } as never),
    ).toBe(snapshot);
  });

  it('applies later node and execution events, in order of arrival', () => {
    const running = applyExecutionEvent(snapshot, {
      executionId: 'ex1',
      nodeId: 'a',
      status: 'RUNNING',
      attempt: 1,
      seq: 4,
    });
    expect(running.nodes).toEqual([
      expect.objectContaining({ nodeId: 'a', nodeType: 'logMessage', status: 'RUNNING' }),
    ]);
    const done = applyExecutionEvent(
      applyExecutionEvent(running, {
        executionId: 'ex1',
        nodeId: 'a',
        status: 'SUCCESS',
        attempt: 1,
        durationMs: 5,
        seq: 5,
      }),
      {
        workspaceId: 'w',
        workflowId: 'f',
        executionId: 'ex1',
        status: 'SUCCESS',
        seq: 6,
        finishedAt: '2026-12-18T00:00:01.000Z',
      },
    );
    expect(done).toMatchObject({
      status: 'SUCCESS',
      eventSeq: 6,
      finishedAt: '2026-12-18T00:00:01.000Z',
    });
    expect(done.nodes).toHaveLength(1);
    expect(done.nodes[0]).toMatchObject({ status: 'SUCCESS', durationMs: 5 });
  });

  it('adds each live log line once', () => {
    const event = {
      executionId: 'ex1',
      level: 'warn' as const,
      message: 'm',
      seq: 7,
      createdAt: 'now',
    };
    const once = appendLiveLog([], event);
    expect(appendLiveLog(once, event)).toBe(once);
    expect(once[0]).toMatchObject({ level: 'WARN', message: 'm', nodeId: null });
  });
});
