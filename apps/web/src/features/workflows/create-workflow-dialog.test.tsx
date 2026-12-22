import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { CreateWorkflowDialog } from './create-workflow-dialog';

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(undefined);
});

describe('CreateWorkflowDialog', () => {
  it('submits the selected tags and closes after creating a workflow', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(JSON.stringify({ data: { id: 'workflow-1' } }), { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('test-token');
    const onCreated = vi.fn(async () => {});
    const user = userEvent.setup();
    render(
      <CreateWorkflowDialog
        base="/workspaces/workspace-1"
        tags={[{ id: 'tag-1', name: 'Finance', color: '#336699' }]}
        onCreated={onCreated}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Create workflow' }));
    await user.type(screen.getByLabelText('Workflow name *'), 'Invoices');
    await user.click(screen.getByRole('checkbox', { name: 'Finance' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Create workflow' }),
    );

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('workflow-1'));
    const [, options] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(options?.body))).toMatchObject({
      name: 'Invoices',
      tagIds: ['tag-1'],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
