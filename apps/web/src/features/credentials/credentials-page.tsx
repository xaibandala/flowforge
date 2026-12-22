import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import { builtInNodeTypes, credentialTypes, getCredentialType } from '@flowforge/nodes';
import {
  hasPermission,
  type CredentialDto,
  type CredentialTestResponse,
  type OffsetPage,
} from '@flowforge/shared-types';
import { Plus } from 'lucide-react';
import { visuallyHidden } from '@/components/common/forms';
import { PageHeader } from '@/components/common/page-header';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { ApiRequestError, api } from '@/lib/api';
import { CredentialDialog } from './credential-form';
import { ListSkeleton } from '@/components/ui/skeleton';

const PAGE_SIZE = 20;

/** Message for C5's 409, naming the workflows that still use the credential. */
export function deleteErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === 'CREDENTIAL_IN_USE') {
    const workflows = (error.details as { workflows?: { name: string }[] } | undefined)?.workflows;
    if (workflows?.length)
      return `Still used by: ${workflows.map((workflow) => workflow.name).join(', ')}. Remove it from those workflows first.`;
  }
  return error instanceof Error ? error.message : 'Could not delete the credential.';
}

export function CredentialsPage() {
  const { workspace } = useWorkspace();
  const queries = useQueryClient();
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState<{ credential?: CredentialDto } | null>(null);
  const base = '/workspaces/' + workspace?.id;
  const canWrite = !!workspace && hasPermission(workspace.role, 'credentials.write');
  const list = useQuery({
    queryKey: ['credentials', workspace?.id, page],
    queryFn: () =>
      api<OffsetPage<CredentialDto>>(`${base}/credentials?page=${page}&pageSize=${PAGE_SIZE}`),
    enabled: !!workspace,
  });

  async function refresh() {
    await queries.invalidateQueries({ queryKey: ['credentials', workspace?.id] });
  }

  async function run(id: string, operation: () => Promise<string>) {
    if (busy) return;
    setBusy(id);
    setNotice('');
    try {
      setNotice(await operation());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The request failed.');
    } finally {
      setBusy('');
    }
  }

  const total = list.data?.meta.total ?? 0;
  return (
    <Stack spacing={3}>
      <PageHeader
        title="Credentials"
        description={`Passwords and tokens nodes use in ${workspace?.name}. They are encrypted and never shown again after saving.`}
        actions={
          canWrite && (
            <Button
              variant="contained"
              startIcon={<Plus size={16} aria-hidden />}
              onClick={() => setDialog({})}
            >
              Add credential
            </Button>
          )
        }
      />
      <Typography role="status" aria-live="polite" variant="body2">
        {notice}
      </Typography>
      {list.isError && <Alert severity="error">Could not load credentials.</Alert>}
      {list.isLoading && <ListSkeleton label="Loading credentials..." rows={3} />}
      {list.isSuccess && total === 0 && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography color="text.secondary">
            No credentials yet. Add one to use SMTP or authenticated HTTP requests in workflows.
          </Typography>
        </Paper>
      )}
      {!!list.data?.data.length && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <Box component="caption" sx={visuallyHidden}>
              Credentials
            </Box>
            <TableHead sx={{ bgcolor: 'action.hover' }}>
              <TableRow>
                <TableCell scope="col">Name</TableCell>
                <TableCell scope="col">Type</TableCell>
                <TableCell scope="col">Last used</TableCell>
                <TableCell scope="col">Created by</TableCell>
                {canWrite && (
                  <TableCell scope="col">
                    <Box component="span" sx={visuallyHidden}>
                      Actions
                    </Box>
                  </TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.data.map((item) => (
                <TableRow key={item.id} hover>
                  <TableCell component="th" scope="row" sx={{ fontWeight: 500, py: 1.5 }}>
                    {item.name}
                  </TableCell>
                  <TableCell>{getCredentialType(item.type)?.displayName ?? item.type}</TableCell>
                  <TableCell>
                    {item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : 'Never'}
                  </TableCell>
                  <TableCell>{item.createdBy?.name ?? '—'}</TableCell>
                  {canWrite && (
                    <TableCell>
                      <Box
                        sx={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          justifyContent: 'flex-end',
                          gap: 1,
                        }}
                      >
                        {getCredentialType(item.type)?.testable && (
                          <Button
                            variant="outlined"
                            size="small"
                            disabled={!!busy}
                            onClick={() =>
                              void run(item.id, async () => {
                                const result = await api<{ data: CredentialTestResponse }>(
                                  `${base}/credentials/${item.id}/test`,
                                  { method: 'POST' },
                                );
                                return `${item.name}: ${result.data.message}`;
                              })
                            }
                          >
                            {busy === item.id ? 'Testing…' : 'Test'}
                          </Button>
                        )}
                        <Button
                          variant="outlined"
                          size="small"
                          aria-label={`Edit ${item.name}`}
                          disabled={!!busy}
                          onClick={() =>
                            void run(item.id, async () => {
                              const detail = await api<{ data: CredentialDto }>(
                                `${base}/credentials/${item.id}`,
                              );
                              setDialog({ credential: detail.data });
                              return '';
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          variant="outlined"
                          color="error"
                          size="small"
                          aria-label={`Delete ${item.name}`}
                          disabled={!!busy}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Delete ${item.name}? Workflows can no longer use it.`,
                              )
                            )
                              return;
                            void run(item.id, async () => {
                              try {
                                await api(`${base}/credentials/${item.id}`, { method: 'DELETE' });
                              } catch (error) {
                                throw new Error(deleteErrorMessage(error), { cause: error });
                              }
                              await refresh();
                              return `${item.name} deleted.`;
                            });
                          }}
                        >
                          Delete
                        </Button>
                      </Box>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {total > PAGE_SIZE && (
        <Box
          component="nav"
          aria-label="Pages"
          sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}
        >
          <Button
            variant="outlined"
            size="small"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Typography component="span" variant="body2">
            Page {page} of {Math.ceil(total / PAGE_SIZE)}
          </Typography>
          <Button
            variant="outlined"
            size="small"
            disabled={page * PAGE_SIZE >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </Box>
      )}
      <Integrations />
      {dialog && (
        <CredentialDialog
          base={base}
          credential={dialog.credential}
          onClose={() => setDialog(null)}
          onDone={async (message) => {
            setDialog(null);
            setNotice(message);
            await refresh();
          }}
        />
      )}
    </Stack>
  );
}

/** What FlowForge connects to: node types and the credential types they accept. */
function Integrations() {
  const withCredentials = builtInNodeTypes.filter((node) => node.credentialSlots?.length);
  return (
    <Stack component="section" spacing={2} aria-labelledby="integrations-heading">
      <Typography id="integrations-heading" variant="h2">
        Integrations
      </Typography>
      <Box
        component="ul"
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          listStyle: 'none',
          m: 0,
          p: 0,
        }}
      >
        {credentialTypes.map((type) => (
          <Card component="li" key={type.type} sx={{ p: 2 }}>
            <Typography variant="h4" component="h3">
              {type.displayName}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {type.description}
            </Typography>
            <Typography variant="body2" sx={{ mt: 1 }}>
              Used by:{' '}
              {withCredentials
                .filter((node) =>
                  node.credentialSlots!.some((slot) => slot.types.includes(type.type)),
                )
                .map((node) => node.displayName)
                .join(', ')}
            </Typography>
          </Card>
        ))}
      </Box>
    </Stack>
  );
}
