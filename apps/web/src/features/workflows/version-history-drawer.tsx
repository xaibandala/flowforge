import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Drawer from '@mui/material/Drawer';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { OffsetPage, WorkflowGraph } from '@flowforge/shared-types';
import { api } from '@/lib/api';
import type { Version } from './types';

interface VersionDetail extends Version {
  graph: WorkflowGraph;
}

export function VersionHistoryDrawer({
  base,
  workspaceId,
  workflowId,
  canWrite,
  archived,
  expectedRevision,
  onRestored,
}: {
  base: string;
  workspaceId: string;
  workflowId: string;
  canWrite: boolean;
  archived: boolean;
  expectedRevision: number;
  onRestored: () => Promise<void>;
}) {
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const versions = useQuery({
    queryKey: ['workflow-versions', workspaceId, workflowId, page],
    queryFn: () => api<OffsetPage<Version>>(base + '/versions?page=' + page),
    enabled: open,
  });
  const selected = useQuery({
    queryKey: ['workflow-version', workspaceId, workflowId, selectedId],
    queryFn: () => api<{ data: VersionDetail }>(base + '/versions/' + selectedId),
    enabled: open && !!selectedId,
  });

  function openDrawer() {
    setMessage('');
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setSelectedId(null);
  }

  async function restore(version: Version) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await api(base + '/versions/' + version.id + '/restore', {
        method: 'POST',
        body: { expectedRevision },
      });
      await onRestored();
      setMessage(`Version ${version.versionNumber} copied to the draft.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not restore this version.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="outlined"
        // Points at the panel only while it exists (it is unmounted when closed).
        aria-controls={open ? headingId + '-panel' : undefined}
        aria-expanded={open}
        onClick={openDrawer}
      >
        Version history
      </Button>
      <Drawer
        anchor="right"
        open={open}
        onClose={close}
        slotProps={{
          paper: {
            id: headingId + '-panel',
            role: 'dialog',
            'aria-modal': true,
            'aria-labelledby': headingId,
            sx: { width: { xs: '100%', sm: 440 }, p: 2.5 },
          },
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 2,
          }}
        >
          <Typography id={headingId} variant="h2" component="h1">
            Version history
          </Typography>
          <Button variant="outlined" size="small" autoFocus onClick={close}>
            Close
          </Button>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Published versions, newest first.
        </Typography>
        <Typography role="status" variant="body2" sx={{ mt: 1.5 }}>
          {message}
        </Typography>
        {versions.isPending && (
          <Typography role="status" variant="body2">
            Loading versions...
          </Typography>
        )}
        {versions.error && <Alert severity="error">{versions.error.message}</Alert>}
        {versions.data?.data.length === 0 && (
          <Typography sx={{ mt: 2 }}>No published versions yet.</Typography>
        )}
        <Stack component="ol" spacing={1.5} sx={{ mt: 2, mb: 0, p: 0, listStyle: 'none' }}>
          {versions.data?.data.map((version) => (
            <Paper component="li" variant="outlined" key={version.id} sx={{ p: 1.5 }}>
              <Typography sx={{ fontWeight: 500 }}>
                Version {version.versionNumber}
                {version.isCurrent ? ' · Current' : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {new Date(version.createdAt).toLocaleString()}
              </Typography>
              {version.changeNote && (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {version.changeNote}
                </Typography>
              )}
              <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  aria-expanded={selectedId === version.id}
                  onClick={() => setSelectedId(selectedId === version.id ? null : version.id)}
                >
                  {selectedId === version.id ? 'Hide details' : 'View details'}
                </Button>
                {canWrite && !archived && (
                  <Button size="small" disabled={busy} onClick={() => void restore(version)}>
                    Copy to draft
                  </Button>
                )}
              </Stack>
              {selectedId === version.id && (
                <Box
                  sx={{
                    mt: 1,
                    p: 1.5,
                    borderRadius: 1,
                    bgcolor: 'action.hover',
                    typography: 'body2',
                  }}
                >
                  {selected.isPending && <p role="status">Loading version details...</p>}
                  {selected.error && <Alert severity="error">{selected.error.message}</Alert>}
                  {selected.data && (
                    <Box component="p" sx={{ m: 0 }}>
                      Graph schema {selected.data.data.graph.schemaVersion} ·{' '}
                      {selected.data.data.graph.nodes.length} nodes ·{' '}
                      {selected.data.data.graph.edges.length} edges
                    </Box>
                  )}
                </Box>
              )}
            </Paper>
          ))}
        </Stack>
        {versions.data && (
          <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1.5, typography: 'body2' }}>
            <Button
              variant="outlined"
              size="small"
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
                setSelectedId(null);
              }}
            >
              Previous
            </Button>
            <span>
              Page {page} of{' '}
              {Math.max(1, Math.ceil(versions.data.meta.total / versions.data.meta.pageSize))}
            </span>
            <Button
              variant="outlined"
              size="small"
              disabled={page * versions.data.meta.pageSize >= versions.data.meta.total}
              onClick={() => {
                setPage(page + 1);
                setSelectedId(null);
              }}
            >
              Next
            </Button>
          </Box>
        )}
      </Drawer>
    </>
  );
}
