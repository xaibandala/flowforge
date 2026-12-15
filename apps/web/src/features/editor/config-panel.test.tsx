import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { builtInNodeTypes } from '@flowforge/nodes';
import type { WorkflowGraph } from '@flowforge/shared-types';
import { ConfigPanel } from './config-panel';

function nodeFor(type: string, config: Record<string, unknown>): WorkflowGraph['nodes'][number] {
  return {
    id: 'test',
    type,
    typeVersion: 1,
    name: 'Test',
    position: { x: 0, y: 0 },
    config,
    credentials: {},
    settings: {},
  };
}

describe('node configuration forms', () => {
  for (const definition of builtInNodeTypes) {
    it(`submits valid defaults for ${definition.type}`, async () => {
      const onConfig = vi.fn();
      const user = userEvent.setup();
      const { unmount } = render(
        <ConfigPanel
          node={nodeFor(definition.type, definition.defaultConfig)}
          onRename={() => true}
          onConfig={onConfig}
          onDelete={() => {}}
        />,
      );
      await user.click(screen.getByRole('button', { name: 'Apply configuration' }));
      await waitFor(() => expect(onConfig).toHaveBeenCalledOnce());
      expect(definition.configSchema.safeParse(onConfig.mock.calls[0]![0]).success).toBe(true);
      unmount();
    });
  }

  it('shows invalid JSON next to the field and prevents applying it', async () => {
    const definition = builtInNodeTypes.find((item) => item.type === 'switch')!;
    const onConfig = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfigPanel
        node={nodeFor(definition.type, definition.defaultConfig)}
        onRename={() => true}
        onConfig={onConfig}
        onDelete={() => {}}
      />,
    );
    await user.clear(screen.getByLabelText('Cases'));
    await user.type(screen.getByLabelText('Cases'), 'oops');
    await user.click(screen.getByRole('button', { name: 'Apply configuration' }));
    expect(await screen.findByText('Enter valid JSON.')).toBeInTheDocument();
    expect(onConfig).not.toHaveBeenCalled();
  });
});
