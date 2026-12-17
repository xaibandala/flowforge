import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { describe, expect, it } from 'vitest';
import { useEditorStore } from '../editor-store';
import { IssuesPanel } from './issues-panel';
import { validateForPublish } from './use-validation';

const graph: WorkflowGraph = {
  schemaVersion: 1,
  nodes: [
    {
      id: 'n_log',
      type: 'logMessage',
      typeVersion: 1,
      name: 'Log',
      position: { x: 0, y: 0 },
      config: { level: 'info', message: '{{ $node["Nope"].output }}' },
      credentials: {},
      settings: {},
    },
  ],
  edges: [],
};

describe('IssuesPanel', () => {
  it('lists editor validation issues and focuses the node when one is clicked', async () => {
    const { issues } = validateForPublish(graph);
    expect(issues.map((issue) => issue.code)).toEqual(['NO_TRIGGER', 'EXPRESSION_REFERENCE']);
    render(<IssuesPanel issues={issues} graph={graph} />);

    expect(screen.getByRole('heading', { name: 'Problems: 2 errors, 0 warnings' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /There is no node named "Nope"/ }));
    expect(useEditorStore.getState()).toMatchObject({
      selectedNodeId: 'n_log',
      focusRequest: { nodeId: 'n_log', tick: 1 },
    });
  });
});
