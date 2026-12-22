import { useEffect, useRef, useState } from 'react';
import { useBlocker, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { builtInNodeTypes } from '@flowforge/nodes';
import { hasPermission, type NodeExecutionStatusName } from '@flowforge/shared-types';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { LayoutGrid, Power, Redo2, Save, Undo2, Upload } from 'lucide-react';
import { visuallyHidden } from '@/components/common/forms';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import type { Workflow } from '@/features/workflows/types';
import { ApiRequestError, api } from '@/lib/api';
import { autoLayout } from './auto-layout';
import { ConfigPanel } from './config-panel';
import { CredentialPicker } from './credential-picker';
import { RunPanel } from './run-panel';
import { WebhookPanel } from './webhook-panel';
import { useEditorStore } from './editor-store';
import { WorkflowCanvas } from './workflow-canvas';
import { IssuesPanel } from './validation/issues-panel';
import { issuesFor, useGraphValidation } from './validation/use-validation';

export function EditorPage() {
  const { workflowId } = useParams();
  const { workspace } = useWorkspace();
  const queries = useQueryClient();
  const base = `/workspaces/${workspace?.id}/workflows/${workflowId}`;
  const key = `${workspace?.id}/${workflowId}`;
  const loaded = useRef('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState<number | null>(null);
  const [runStatuses, setRunStatuses] = useState<Record<string, NodeExecutionStatusName>>();
  const graph = useEditorStore((state) => state.graph);
  const name = useEditorStore((state) => state.name);
  const revision = useEditorStore((state) => state.draftRevision);
  const validation = useGraphValidation();
  const errorCount = validation.issues.filter((issue) => issue.severity === 'error').length;
  const dirty = useEditorStore((state) => state.dirty);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const past = useEditorStore((state) => state.past);
  const future = useEditorStore((state) => state.future);
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const canPublish = !!workspace && hasPermission(workspace.role, 'workflows.publish');
  const canRun = !!workspace && hasPermission(workspace.role, 'executions.run');
  const workflow = useQuery({
    queryKey: ['workflow', workspace?.id, workflowId],
    queryFn: () => api<{ data: Workflow }>(base),
    enabled: !!workspace && !!workflowId,
  });
  const item = workflow.data?.data;
  const readOnly = !canWrite || item?.status === 'ARCHIVED';
  const blocker = useBlocker(dirty);

  useEffect(() => {
    if (item && loaded.current !== key) {
      useEditorStore.getState().load(item.draftGraph, item.name, item.draftRevision);
      loaded.current = key;
    }
  }, [item, key]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!useEditorStore.getState().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !readOnly) {
        event.preventDefault();
        if (event.shiftKey) useEditorStore.getState().redo();
        else useEditorStore.getState().undo();
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        const selected = useEditorStore.getState().selectedNodeId;
        if (selected) {
          event.preventDefault();
          useEditorStore.getState().deleteNode(selected);
        }
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [readOnly]);

  async function refresh() {
    await Promise.all([
      queries.invalidateQueries({ queryKey: ['workflow', workspace?.id, workflowId] }),
      queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] }),
      queries.invalidateQueries({ queryKey: ['webhooks', workspace?.id, workflowId] }),
    ]);
  }
  function report(error: unknown) {
    if (error instanceof ApiRequestError && error.code === 'WORKFLOW_REVISION_CONFLICT') {
      const details = error.details as { currentRevision?: number } | undefined;
      setConflict(details?.currentRevision ?? 0);
      return;
    }
    setNotice(error instanceof Error ? error.message : 'The request failed.');
  }
  async function save(
    expectedRevision = useEditorStore.getState().draftRevision,
  ): Promise<Workflow | null> {
    if (busy || readOnly) return null;
    const trimmedName = useEditorStore.getState().name.trim();
    if (!trimmedName || trimmedName.length > 150) {
      setNotice('Enter a workflow name between 1 and 150 characters.');
      return null;
    }
    useEditorStore.getState().setName(trimmedName);
    const snapshot = useEditorStore.getState();
    setBusy(true);
    setNotice('');
    try {
      const result = await api<{ data: Workflow }>(base, {
        method: 'PATCH',
        body: { expectedRevision, name: snapshot.name, graph: snapshot.graph },
      });
      useEditorStore.getState().markSaved(snapshot.graph, snapshot.name, result.data.draftRevision);
      setConflict(null);
      setNotice('Draft saved.');
      await refresh();
      return result.data;
    } catch (error) {
      report(error);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (busy || readOnly || !canPublish) return;
    let current = item;
    if (useEditorStore.getState().dirty) current = (await save()) ?? undefined;
    if (!current) return;
    setBusy(true);
    setNotice('');
    try {
      await api(base + '/publish', {
        method: 'POST',
        body: { expectedRevision: current.draftRevision },
      });
      setNotice('Version published.');
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  /** F9/F10: turns the published version's triggers on or off. */
  async function setActive(active: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await api(base + (active ? '/activate' : '/deactivate'), { method: 'POST' });
      setNotice(active ? 'Workflow activated: its triggers are on.' : 'Workflow deactivated.');
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function reloadLatest() {
    setBusy(true);
    try {
      const latest = await api<{ data: Workflow }>(base);
      useEditorStore
        .getState()
        .load(latest.data.draftGraph, latest.data.name, latest.data.draftRevision);
      queries.setQueryData(['workflow', workspace?.id, workflowId], latest);
      setConflict(null);
      setNotice('Latest draft loaded.');
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  /** A test run uses the draft as saved: save pending changes first. */
  async function prepareDraft(): Promise<number | null> {
    if (!useEditorStore.getState().dirty) return useEditorStore.getState().draftRevision;
    const saved = await save();
    return saved?.draftRevision ?? null;
  }
  const selected = graph.nodes.find((node) => node.id === selectedNodeId);

  return (
    <Stack spacing={2}>
      {workflow.isPending && (
        <Box role="status">
          <Box component="span" sx={visuallyHidden}>
            Loading editor...
          </Box>
          <Skeleton variant="rounded" height={40} sx={{ mb: 2 }} aria-hidden />
          <Skeleton variant="rounded" height="min(65vh, 48rem)" aria-hidden />
        </Box>
      )}
      {workflow.error && (
        <Alert severity="error" role="alert">
          {workflow.error.message}
        </Alert>
      )}
      {item && (
        <>
          <Box
            component="header"
            sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}
          >
            <Box sx={{ minWidth: 208, flex: 1 }}>
              <TextField
                id="editor-workflow-name"
                label="Workflow name"
                value={name}
                disabled={readOnly}
                onChange={(event) => useEditorStore.getState().setName(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 150 } }}
              />
            </Box>
            <Typography variant="body2" color="text.secondary">
              Revision {revision}
              {dirty ? ' · Unsaved changes' : ''}
            </Typography>
            {!readOnly && (
              <>
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<Undo2 size={16} />}
                  disabled={!past.length || busy}
                  onClick={() => useEditorStore.getState().undo()}
                >
                  Undo
                </Button>
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<Redo2 size={16} />}
                  disabled={!future.length || busy}
                  onClick={() => useEditorStore.getState().redo()}
                >
                  Redo
                </Button>
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<LayoutGrid size={16} />}
                  disabled={!graph.nodes.length || busy}
                  onClick={() => useEditorStore.getState().setPositions(autoLayout(graph))}
                >
                  Auto layout
                </Button>
                <Button
                  variant="contained"
                  startIcon={<Save size={16} />}
                  disabled={!dirty || busy}
                  onClick={() => void save()}
                >
                  {busy ? 'Working...' : 'Save draft'}
                </Button>
                {canPublish && (
                  <Button
                    variant="outlined"
                    startIcon={<Upload size={16} />}
                    disabled={busy || errorCount > 0}
                    aria-describedby={errorCount ? 'publish-blocked' : undefined}
                    onClick={() => void publish()}
                  >
                    Publish
                  </Button>
                )}
                {canPublish && item.publishedVersion && (
                  <Button
                    variant="outlined"
                    startIcon={<Power size={16} />}
                    disabled={busy}
                    aria-pressed={item.status === 'ACTIVE'}
                    onClick={() => void setActive(item.status !== 'ACTIVE')}
                  >
                    {item.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </Button>
                )}
              </>
            )}
          </Box>
          <Typography role="status" variant="body2" sx={{ minHeight: 20 }}>
            {notice}
          </Typography>
          {canPublish && !readOnly && errorCount > 0 && (
            <Typography id="publish-blocked" variant="body2" color="text.secondary">
              Fix {errorCount} {errorCount === 1 ? 'error' : 'errors'} below to publish.
            </Typography>
          )}
          {workspace && workflowId && (
            <RunPanel
              workspaceId={workspace.id}
              workflowId={workflowId}
              published={!!item.publishedVersion}
              canRun={canRun && item.status !== 'ARCHIVED'}
              prepareDraft={prepareDraft}
              onStatuses={setRunStatuses}
            />
          )}
          {workspace && workflowId && item.publishedVersion && (
            <WebhookPanel
              workspaceId={workspace.id}
              workflowId={workflowId}
              canManage={canPublish}
            />
          )}
          <Box
            sx={{
              display: 'grid',
              gap: 2,
              gridTemplateColumns: { xs: '1fr', xl: '12rem minmax(0, 1fr) 20rem' },
              alignItems: 'start',
            }}
          >
            <Paper component="aside" variant="outlined" aria-label="Node palette" sx={{ p: 1.5 }}>
              <Stack spacing={2}>
                <Typography variant="h3" component="h2">
                  Nodes
                </Typography>
                {(['trigger', 'action', 'logic', 'utility'] as const).map((category) => (
                  <Stack component="section" key={category} spacing={1}>
                    <Typography
                      variant="caption"
                      component="h3"
                      color="text.secondary"
                      sx={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}
                    >
                      {category}
                    </Typography>
                    {builtInNodeTypes
                      .filter((definition) => definition.category === category)
                      .map((definition) => (
                        <Button
                          key={definition.type}
                          variant="outlined"
                          color="inherit"
                          fullWidth
                          draggable={!readOnly}
                          disabled={readOnly}
                          title={definition.description}
                          sx={{
                            minHeight: 44,
                            justifyContent: 'flex-start',
                            textAlign: 'left',
                            borderColor: 'divider',
                            fontWeight: 400,
                          }}
                          onDragStart={(event) =>
                            event.dataTransfer.setData(
                              'application/flowforge-node',
                              definition.type,
                            )
                          }
                          onClick={() =>
                            useEditorStore.getState().addNode(definition.type, {
                              x: 100 + graph.nodes.length * 35,
                              y: 100 + graph.nodes.length * 35,
                            })
                          }
                        >
                          {definition.displayName}
                        </Button>
                      ))}
                  </Stack>
                ))}
              </Stack>
            </Paper>
            <WorkflowCanvas
              readOnly={readOnly}
              issues={validation.issues}
              runStatuses={runStatuses}
            />
            {selected && !readOnly ? (
              <Stack spacing={2}>
                <ConfigPanel
                  key={`${selected.id}:${selected.name}:${JSON.stringify(selected.config)}`}
                  node={selected}
                  issues={issuesFor(validation.issues, { nodeId: selected.id })}
                  onRename={(value) => useEditorStore.getState().renameNode(selected.id, value)}
                  onConfig={(value) => useEditorStore.getState().updateConfig(selected.id, value)}
                  onDelete={() => useEditorStore.getState().deleteNode(selected.id)}
                />
                {workspace && (
                  <CredentialPicker
                    workspaceId={workspace.id}
                    node={selected}
                    onChange={(slot, credentialId) =>
                      useEditorStore.getState().setCredential(selected.id, slot, credentialId)
                    }
                  />
                )}
              </Stack>
            ) : (
              <Paper component="aside" variant="outlined" sx={{ p: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  {selected ? `Selected: ${selected.name}` : 'Select a node to configure it.'}
                </Typography>
              </Paper>
            )}
          </Box>
          <IssuesPanel issues={validation.issues} graph={graph} />
        </>
      )}
      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Unsaved changes</DialogTitle>
        <DialogContent>
          <DialogContentText>Leave this page and discard changes to the draft?</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => blocker.reset?.()}>
            Keep editing
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => blocker.proceed?.()}>
            Discard and leave
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={conflict !== null}
        onClose={() => setConflict(null)}
        maxWidth="sm"
        fullWidth
        slotProps={{
          // Keeps the dialog's accessible name; the heading says what happened.
          paper: { 'aria-label': 'Revision conflict', 'aria-labelledby': undefined },
        }}
      >
        <DialogTitle>Draft changed elsewhere</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The server is at revision {conflict}. Reload its latest draft or overwrite it with your
            current changes.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap' }}>
          <Button variant="contained" disabled={busy} onClick={() => void reloadLatest()}>
            Load latest
          </Button>
          <Button
            variant="outlined"
            disabled={busy || conflict === null || conflict < 1}
            onClick={() => conflict !== null && void save(conflict)}
          >
            Overwrite with my draft
          </Button>
          <Button variant="outlined" color="inherit" onClick={() => setConflict(null)}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
