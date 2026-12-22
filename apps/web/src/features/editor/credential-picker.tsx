import { useId } from 'react';
import { Link as RouterLink } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { getCredentialType, getNodeDefinition } from '@flowforge/nodes';
import type { CredentialDto, OffsetPage, WorkflowGraph } from '@flowforge/shared-types';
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
    <Paper component="section" variant="outlined" aria-labelledby={id} sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography id={id} variant="h3" component="h2">
          Credentials
        </Typography>
        {credentials.isError && (
          <Alert severity="error" role="alert">
            Could not load credentials.
          </Alert>
        )}
        {slots.map((slot) => {
          const options = (credentials.data?.data ?? []).filter((item) =>
            slot.types.includes(item.type),
          );
          const selected = node.credentials?.[slot.name] ?? '';
          const kinds = slot.types.map((type) => getCredentialType(type)?.displayName ?? type);
          return (
            <TextField
              key={slot.name}
              select
              id={`${id}-${slot.name}`}
              label={`${slot.label}${slot.required ? ' *' : ''}`}
              value={selected}
              onChange={(event) => onChange(slot.name, event.target.value || null)}
              helperText={
                <>
                  Accepts {kinds.join(', ')}.{' '}
                  {credentials.isSuccess && !options.length && (
                    <Link component={RouterLink} to="/credentials">
                      Add a credential
                    </Link>
                  )}
                </>
              }
              slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
            >
              <MenuItem value="">{slot.required ? 'Choose a credential' : 'None'}</MenuItem>
              {selected && !options.some((item) => item.id === selected) && (
                <MenuItem value={selected}>Missing credential</MenuItem>
              )}
              {options.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.name} ({getCredentialType(item.type)?.displayName ?? item.type})
                </MenuItem>
              ))}
            </TextField>
          );
        })}
      </Stack>
    </Paper>
  );
}
