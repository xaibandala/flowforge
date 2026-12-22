import { useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Divider from '@mui/material/Divider';
import Checkbox from '@mui/material/Checkbox';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import FormLabel from '@mui/material/FormLabel';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { hasPermission } from '@flowforge/shared-types';
import { Archive, ArchiveRestore, PenLine, Trash2, Upload } from 'lucide-react';
import { ActionForm, Field, visuallyHidden } from '@/components/common/forms';
import { PageHeader } from '@/components/common/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import type { Tag, Workflow } from './types';
import { tagOptionSx } from './create-workflow-dialog';
import { VersionHistoryDrawer } from './version-history-drawer';
import { WorkflowStatus } from './workflow-status';

export function WorkflowDetailPage() {
  const { workflowId } = useParams();
  const { workspace } = useWorkspace();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const base = '/workspaces/' + workspace?.id + '/workflows/' + workflowId;
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const canPublish = !!workspace && hasPermission(workspace.role, 'workflows.publish');
  const tags = useQuery({
    queryKey: ['tags', workspace?.id],
    queryFn: () => api<{ data: Tag[] }>('/workspaces/' + workspace?.id + '/tags'),
    enabled: !!workspace,
  });
  const workflow = useQuery({
    queryKey: ['workflow', workspace?.id, workflowId],
    queryFn: () => api<{ data: Workflow }>(base),
    enabled: !!workspace && !!workflowId,
  });
  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['workflow', workspace?.id, workflowId] });
    await queries.invalidateQueries({ queryKey: ['workflow-versions', workspace?.id, workflowId] });
    await queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] });
  }
  async function act(operation: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await operation();
      await refresh();
      setNotice(success);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  }
  const item = workflow.data?.data;
  return (
    <Stack spacing={3}>
      {workflow.isLoading && <ListSkeleton label="Loading workflow..." rows={4} />}
      {workflow.error && <Alert severity="error">{workflow.error.message}</Alert>}
      {item && (
        <>
          <PageHeader
            title={item.name}
            description={item.description || undefined}
            actions={
              <Button
                component={RouterLink}
                to={`/workflows/${workflowId}/edit`}
                variant="contained"
                startIcon={<PenLine size={16} />}
              >
                Open visual editor
              </Button>
            }
          />
          {/* Live region stays mounted (so updates are announced) but takes no space when empty. */}
          <Box role="status" sx={notice ? undefined : visuallyHidden}>
            {notice && (
              <Alert severity="info" onClose={() => setNotice('')}>
                {notice}
              </Alert>
            )}
          </Box>
          <Box
            sx={{
              display: 'grid',
              gap: 3,
              alignItems: 'start',
              gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 300px' },
            }}
          >
            {canWrite && tags.isPending && <Typography role="status">Loading tags...</Typography>}
            {canWrite && tags.error && <Alert severity="error">{tags.error.message}</Alert>}
            {canWrite && item.status !== 'ARCHIVED' && tags.isSuccess && (
              <ActionForm
                key={item.draftRevision}
                title="Workflow details"
                action={'/api/v1' + base}
                submitLabel="Save details"
                onSubmit={async (data) => {
                  await api(base, {
                    method: 'PATCH',
                    body: {
                      expectedRevision: item.draftRevision,
                      name: data.get('name'),
                      description: data.get('description') || null,
                      tagIds: data.getAll('tagIds'),
                    },
                  });
                  await refresh();
                }}
              >
                <Field
                  label="Workflow name"
                  name="name"
                  defaultValue={item.name}
                  required
                  maxLength={150}
                />
                <Field
                  label="Description"
                  name="description"
                  defaultValue={item.description ?? ''}
                  maxLength={1000}
                />
                {!!tags.data?.data.length && (
                  <FormControl component="fieldset">
                    <FormLabel
                      component="legend"
                      sx={{ mb: 1, typography: 'body2', fontWeight: 500 }}
                    >
                      Tags
                    </FormLabel>
                    <FormGroup row sx={{ gap: 1 }}>
                      {tags.data.data.map((tag) => (
                        <FormControlLabel
                          key={tag.id}
                          sx={tagOptionSx}
                          control={
                            <Checkbox
                              size="small"
                              name="tagIds"
                              value={tag.id}
                              defaultChecked={item.tags.some((assigned) => assigned.id === tag.id)}
                            />
                          }
                          label={tag.name}
                        />
                      ))}
                    </FormGroup>
                  </FormControl>
                )}
              </ActionForm>
            )}
            <Card component="section" aria-labelledby="actions-heading">
              <Box sx={{ p: 2.5 }}>
                <Typography id="actions-heading" variant="h2" sx={{ mb: 2 }}>
                  Overview
                </Typography>
                <Box
                  component="dl"
                  sx={{
                    m: 0,
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr',
                    columnGap: 2,
                    rowGap: 1.25,
                    alignItems: 'center',
                    '& dt': { color: 'text.secondary', typography: 'body2' },
                    '& dd': { m: 0, typography: 'body2', fontWeight: 600, textAlign: 'right' },
                  }}
                >
                  <dt>Status</dt>
                  <dd>
                    <WorkflowStatus workflow={item} />
                  </dd>
                  <dt>Published</dt>
                  <dd>
                    {item.publishedVersion
                      ? `Version ${item.publishedVersion.versionNumber}`
                      : 'Not yet'}
                  </dd>
                  <dt>Draft revision</dt>
                  <dd>{item.draftRevision}</dd>
                </Box>
              </Box>
              <Divider />
              <Stack spacing={1} sx={{ p: 2.5 }}>
                <VersionHistoryDrawer
                  base={base}
                  workspaceId={workspace!.id}
                  workflowId={workflowId!}
                  canWrite={canWrite}
                  archived={item.status === 'ARCHIVED'}
                  expectedRevision={item.draftRevision}
                  onRestored={async () => {
                    await refresh();
                    setNotice('A published version was copied to the draft.');
                  }}
                />
                {canPublish && item.status !== 'ARCHIVED' && (
                  <Button
                    variant="contained"
                    startIcon={<Upload size={16} />}
                    disabled={busy || !item.hasUnpublishedChanges}
                    onClick={() =>
                      void act(
                        () =>
                          api(base + '/publish', {
                            method: 'POST',
                            body: { expectedRevision: item.draftRevision },
                          }),
                        'Version published.',
                      )
                    }
                  >
                    Publish draft
                  </Button>
                )}
                {canPublish && (
                  <Button
                    variant="outlined"
                    color="inherit"
                    startIcon={
                      item.status === 'ARCHIVED' ? (
                        <ArchiveRestore size={16} />
                      ) : (
                        <Archive size={16} />
                      )
                    }
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          api(base + (item.status === 'ARCHIVED' ? '/restore' : '/archive'), {
                            method: 'POST',
                          }),
                        item.status === 'ARCHIVED' ? 'Workflow restored.' : 'Workflow archived.',
                      )
                    }
                  >
                    {item.status === 'ARCHIVED' ? 'Restore workflow' : 'Archive workflow'}
                  </Button>
                )}
              </Stack>
              {canWrite && item.status !== 'ACTIVE' && (
                <>
                  <Divider />
                  <Box sx={{ p: 2.5 }}>
                    <Typography variant="h3" sx={{ color: 'error.main', mb: 0.5 }}>
                      Danger zone
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                      Deletes the workflow, its versions and its run history.
                    </Typography>
                    <Button
                      fullWidth
                      variant="outlined"
                      color="error"
                      startIcon={<Trash2 size={16} />}
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(`Permanently delete ${item.name} and all its versions?`)
                        )
                          return;
                        void act(async () => {
                          await api(base, { method: 'DELETE' });
                          void navigate('/workflows');
                        }, 'Workflow deleted.');
                      }}
                    >
                      Delete workflow
                    </Button>
                  </Box>
                </>
              )}
            </Card>
          </Box>
        </>
      )}
    </Stack>
  );
}
