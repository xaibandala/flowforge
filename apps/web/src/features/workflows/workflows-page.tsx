import { useState, type FormEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip, { type ChipProps } from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Copy, Pencil, Search, Tags, Trash2, X } from 'lucide-react';
import { hasPermission, type OffsetPage } from '@flowforge/shared-types';
import { Field, visuallyHidden } from '@/components/common/forms';
import { PageHeader } from '@/components/common/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { api } from '@/lib/api';
import type { Tag, WorkflowSummary } from './types';
import { CreateWorkflowDialog } from './create-workflow-dialog';

const selectSx = { width: { xs: '100%', md: 176 }, flexShrink: 0 };

const STATUS_TONE: Record<WorkflowSummary['status'], ChipProps['color']> = {
  ACTIVE: 'success',
  INACTIVE: 'warning',
  DRAFT: 'info',
  ARCHIVED: 'default',
};

function WorkflowStatus({ workflow }: { workflow: WorkflowSummary }) {
  const status = workflow.status;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Chip
        variant="outlined"
        color={STATUS_TONE[status]}
        label={status.charAt(0) + status.slice(1).toLowerCase()}
      />
      {workflow.hasUnpublishedChanges && (
        <Typography component="span" variant="caption" color="text.secondary">
          Unpublished changes
        </Typography>
      )}
    </Box>
  );
}

function TagDot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{ width: size, height: size, borderRadius: '50%', bgcolor: color, flexShrink: 0 }}
    />
  );
}

function TagChip({ tag }: { tag: Tag }) {
  return <Chip variant="outlined" icon={<TagDot color={tag.color} />} label={tag.name} />;
}

export function WorkflowsPage() {
  const { workspace } = useWorkspace();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [tagId, setTagId] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const base = '/workspaces/' + workspace?.id;
  const canWrite = !!workspace && hasPermission(workspace.role, 'workflows.write');
  const tags = useQuery({
    queryKey: ['tags', workspace?.id],
    queryFn: () => api<{ data: Tag[] }>(base + '/tags'),
    enabled: !!workspace,
  });
  const workflows = useQuery({
    queryKey: ['workflows', workspace?.id, page, search, status, tagId],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), search });
      if (status) params.set('status', status);
      if (tagId) params.set('tagId', tagId);
      return api<OffsetPage<WorkflowSummary>>(base + '/workflows?' + params);
    },
    enabled: !!workspace,
  });
  const filtered = !!(search || status || tagId);
  const meta = workflows.data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;

  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['workflows', workspace?.id] });
    await queries.invalidateQueries({ queryKey: ['tags', workspace?.id] });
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

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <PageHeader
        title="Workflows"
        titleId="workflows-heading"
        description={`Manage drafts and published versions in ${workspace?.name}.`}
        actions={
          canWrite && (
            <>
              <Button
                variant="outlined"
                startIcon={<Tags size={16} aria-hidden />}
                aria-expanded={showTags}
                aria-controls="tags-panel"
                onClick={() => setShowTags(!showTags)}
              >
                Manage tags
              </Button>
              <CreateWorkflowDialog
                base={base}
                tags={tags.data?.data ?? []}
                onCreated={async (id) => {
                  await refresh();
                  void navigate('/workflows/' + id);
                }}
              />
            </>
          )
        }
      />

      {canWrite && showTags && (
        <TagsPanel
          base={base}
          tags={tags.data?.data ?? []}
          busy={busy}
          onChanged={refresh}
          onDelete={(tag) =>
            void act(() => api(base + '/tags/' + tag.id, { method: 'DELETE' }), 'Tag deleted.')
          }
          onClose={() => setShowTags(false)}
        />
      )}

      <search>
        <Box
          component="form"
          method="get"
          action="/workflows"
          aria-label="Find workflows"
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            alignItems: { md: 'center' },
            gap: 1,
          }}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setSearch(String(data.get('search') ?? ''));
            setStatus(String(data.get('status') ?? ''));
            setTagId(String(data.get('tagId') ?? ''));
            setPage(1);
          }}
        >
          <TextField
            name="search"
            type="search"
            defaultValue={search}
            placeholder="Search by name"
            sx={{ flex: 1 }}
            slotProps={{
              htmlInput: { maxLength: 100, 'aria-label': 'Search by name' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <Search size={16} aria-hidden />
                  </InputAdornment>
                ),
              },
            }}
          />
          <TextField
            select
            label="Status"
            name="status"
            defaultValue={status}
            sx={selectSx}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">Current workflows</MenuItem>
            <MenuItem value="DRAFT">Draft</MenuItem>
            <MenuItem value="INACTIVE">Inactive</MenuItem>
            <MenuItem value="ACTIVE">Active</MenuItem>
            <MenuItem value="ARCHIVED">Archived</MenuItem>
          </TextField>
          <TextField
            select
            label="Tag"
            name="tagId"
            defaultValue={tagId}
            sx={selectSx}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">All tags</MenuItem>
            {tags.data?.data.map((tag) => (
              <MenuItem key={tag.id} value={tag.id}>
                {tag.name}
              </MenuItem>
            ))}
          </TextField>
          <Button type="submit" variant="outlined" sx={{ height: 40, flexShrink: 0 }}>
            Apply filters
          </Button>
        </Box>
      </search>

      <Typography role="status" variant="body2" sx={notice ? undefined : visuallyHidden}>
        {notice}
      </Typography>
      {workflows.isLoading && <ListSkeleton label="Loading workflows..." />}
      {workflows.error && <Alert severity="error">{workflows.error.message}</Alert>}
      {workflows.data && meta && (
        <Stack component="section" spacing={1.5} aria-labelledby="workflows-heading">
          <TableContainer
            component={Paper}
            variant="outlined"
            role="region"
            aria-label="Workflow results"
            tabIndex={0}
          >
            <Table size="small" sx={{ minWidth: 672 }}>
              <TableHead sx={{ bgcolor: 'action.hover' }}>
                <TableRow>
                  <TableCell scope="col" sx={{ px: 2 }}>
                    Name
                  </TableCell>
                  <TableCell scope="col">Status</TableCell>
                  <TableCell scope="col">Tags</TableCell>
                  <TableCell scope="col">Updated</TableCell>
                  <TableCell scope="col" align="right">
                    <Box component="span" sx={visuallyHidden}>
                      Actions
                    </Box>
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {workflows.data.data.map((workflow) => (
                  <TableRow key={workflow.id} hover>
                    <TableCell component="th" scope="row" sx={{ px: 2, py: 1.5 }}>
                      <Link
                        component={RouterLink}
                        to={'/workflows/' + workflow.id}
                        underline="hover"
                        color="inherit"
                        sx={{ fontWeight: 500 }}
                      >
                        {workflow.name}
                      </Link>
                      {workflow.description && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          noWrap
                          sx={{ display: 'block', maxWidth: 448 }}
                        >
                          {workflow.description}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <WorkflowStatus workflow={workflow} />
                    </TableCell>
                    <TableCell>
                      {workflow.tags.length ? (
                        <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                          {workflow.tags.map((tag) => (
                            <TagChip key={tag.id} tag={tag} />
                          ))}
                        </Box>
                      ) : (
                        <Typography component="span" variant="body2" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>
                      {new Date(workflow.updatedAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell align="right">
                      {canWrite && (
                        <Button
                          size="small"
                          startIcon={<Copy size={14} aria-hidden />}
                          disabled={busy}
                          onClick={() =>
                            void act(
                              () =>
                                api(base + '/workflows/' + workflow.id + '/duplicate', {
                                  method: 'POST',
                                  body: {},
                                }),
                              'Workflow duplicated.',
                            )
                          }
                        >
                          Duplicate
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {workflows.data.data.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      align="center"
                      sx={{ py: 6, color: 'text.secondary', borderBottom: 0 }}
                    >
                      {meta.total > 0
                        ? 'No workflows on this page.'
                        : filtered
                          ? 'No workflows match these filters.'
                          : canWrite
                            ? 'No workflows yet. Create one to get started.'
                            : 'No workflows yet.'}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          {(pages > 1 || page > 1) && (
            <Box
              component="nav"
              aria-label="Pagination"
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.5,
                typography: 'body2',
                color: 'text.secondary',
              }}
            >
              <span>
                Page {page} of {pages}
              </span>
              <Stack direction="row" spacing={1}>
                <Button
                  variant="outlined"
                  size="small"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outlined"
                  size="small"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </Stack>
            </Box>
          )}
        </Stack>
      )}
    </Box>
  );
}

function TagsPanel({
  base,
  tags,
  busy,
  onChanged,
  onDelete,
  onClose,
}: {
  base: string;
  tags: Tag[];
  busy: boolean;
  onChanged: () => Promise<void>;
  onDelete: (tag: Tag) => void;
  onClose: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = tags.find((tag) => tag.id === editingId) ?? null;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = { name: data.get('name'), color: data.get('color') };
    setPending(true);
    setError('');
    try {
      if (editing) await api(base + '/tags/' + editing.id, { method: 'PATCH', body });
      else await api(base + '/tags', { method: 'POST', body });
      form.reset();
      setEditingId(null);
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The request failed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Paper
      component="section"
      variant="outlined"
      id="tags-panel"
      aria-labelledby="tags-heading"
      sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography id="tags-heading" variant="h3" component="h2">
          Tags
        </Typography>
        <IconButton size="small" aria-label="Close tags" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </Box>
      <Box
        component="form"
        key={editing ? editing.id + editing.name + editing.color : 'new'}
        onSubmit={(event: FormEvent<HTMLFormElement>) => void submit(event)}
        aria-label={editing ? 'Edit tag ' + editing.name : 'Create tag'}
        sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 1 }}
      >
        <Box sx={{ flex: 1, minWidth: 192 }}>
          <Field
            label="Tag name"
            name="name"
            required
            maxLength={50}
            defaultValue={editing?.name}
          />
        </Box>
        <Field
          label="Color"
          name="color"
          type="color"
          required
          defaultValue={editing?.color ?? '#6366f1'}
        />
        <Button type="submit" variant="contained" sx={{ height: 40 }} disabled={pending}>
          {pending ? 'Working...' : editing ? 'Save tag' : 'Create tag'}
        </Button>
        {editing && (
          <Button type="button" sx={{ height: 40 }} onClick={() => setEditingId(null)}>
            Cancel editing
          </Button>
        )}
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
      {tags.length ? (
        <Box
          component="ul"
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, listStyle: 'none', m: 0, p: 0 }}
        >
          {tags.map((tag) => (
            <Box
              component="li"
              key={tag.id}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.5,
                border: 1,
                borderColor: 'divider',
                borderRadius: 999,
                py: 0.25,
                pr: 0.5,
                pl: 1.5,
                typography: 'body2',
              }}
            >
              <Box component="span" sx={{ display: 'inline-flex', mr: 0.5 }}>
                <TagDot color={tag.color} size={10} />
              </Box>
              {tag.name}
              <IconButton
                size="small"
                aria-label={'Edit ' + tag.name}
                onClick={() => setEditingId(tag.id)}
              >
                <Pencil size={14} />
              </IconButton>
              <IconButton
                size="small"
                aria-label={'Delete ' + tag.name}
                disabled={busy}
                onClick={() => onDelete(tag)}
              >
                <Trash2 size={14} />
              </IconButton>
            </Box>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No tags yet.
        </Typography>
      )}
    </Paper>
  );
}
