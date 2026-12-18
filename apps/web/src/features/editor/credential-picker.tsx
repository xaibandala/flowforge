import { useId } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { getCredentialType, getNodeDefinition } from '@flowforge/nodes';
import type { CredentialDto, OffsetPage, WorkflowGraph } from '@flowforge/shared-types';
import { controlClass } from '@/components/common/forms';
import { api } from '@/lib/api';

type GraphNode = WorkflowGraph['nodes'][number];

/** One select per credential slot of the node; lists the workspace's credentials that fit. */
export function CredentialPicker({
  workspaceId,
  node,
  onChange,
}: {
  workspaceId: string;
  node: GraphNode;
  onChange: (slot: string, credentialId: string | null) => void;
}) {
  const id = useId();
  const slots = getNodeDefinition(node.type)?.credentialSlots ?? [];
  const credentials = useQuery({
    queryKey: ['credentials', workspaceId, 'all'],
    queryFn: () =>
      api<OffsetPage<CredentialDto>>(`/workspaces/${workspaceId}/credentials?pageSize=100`),
    enabled: slots.length > 0,
  });
  if (!slots.length) return null;
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-card p-4">
      <h2 id={id} className="font-semibold">
        Credentials
      </h2>
      {credentials.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load credentials.
        </p>
      )}
      {slots.map((slot) => {
        const options = (credentials.data?.data ?? []).filter((item) =>
          slot.types.includes(item.type),
        );
        const selected = node.credentials?.[slot.name] ?? '';
        const kinds = slot.types.map((type) => getCredentialType(type)?.displayName ?? type);
        return (
          <div key={slot.name} className="space-y-1.5">
            <label htmlFor={`${id}-${slot.name}`} className="block text-sm font-medium">
              {slot.label}
              {slot.required ? ' *' : ''}
            </label>
            <select
              id={`${id}-${slot.name}`}
              className={controlClass}
              value={selected}
              aria-describedby={`${id}-${slot.name}-hint`}
              onChange={(event) => onChange(slot.name, event.target.value || null)}
            >
              <option value="">{slot.required ? 'Choose a credential' : 'None'}</option>
              {selected && !options.some((item) => item.id === selected) && (
                <option value={selected}>Missing credential</option>
              )}
              {options.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({getCredentialType(item.type)?.displayName ?? item.type})
                </option>
              ))}
            </select>
            <p id={`${id}-${slot.name}-hint`} className="text-sm text-muted-foreground">
              Accepts {kinds.join(', ')}.{' '}
              {credentials.isSuccess && !options.length && (
                <Link to="/credentials" className="underline">
                  Add a credential
                </Link>
              )}
            </p>
          </div>
        );
      })}
    </section>
  );
}
