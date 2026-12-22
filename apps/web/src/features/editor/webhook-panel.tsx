import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { api } from '@/lib/api';

export interface WebhookEndpoint {
  nodeId: string;
  nodeName: string;
  url: string;
  method: string;
  requireSignature: boolean;
  isActive: boolean;
  signingSecret?: string;
}

/** Shell-safe single-quoted string. */
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** cURL example that signs the body the way the API checks it (api spec T3). */
export function curlExample(endpoint: WebhookEndpoint): string {
  const body = '{"hello":"world"}';
  if (!endpoint.requireSignature)
    return `curl -X POST ${quote(endpoint.url)} \\\n  -H 'Content-Type: application/json' \\\n  -d ${quote(body)}`;
  return [
    `SECRET=${quote(endpoint.signingSecret ?? '<signing secret>')}`,
    `BODY=${quote(body)}`,
    'TS=$(date +%s)',
    'SIG=$(printf \'%s.%s\' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed \'s/^.* //\')',
    `curl -X POST ${quote(endpoint.url)} \\`,
    "  -H 'Content-Type: application/json' \\",
    '  -H "X-FlowForge-Timestamp: $TS" \\',
    '  -H "X-FlowForge-Signature: v1=$SIG" \\',
    '  -d "$BODY"',
  ].join('\n');
}

/** Node.js example using only built-in modules. */
export function nodeExample(endpoint: WebhookEndpoint): string {
  return [
    "import { createHmac } from 'node:crypto';",
    '',
    "const body = JSON.stringify({ hello: 'world' });",
    'const timestamp = Math.floor(Date.now() / 1000);',
    `const secret = process.env.FLOWFORGE_WEBHOOK_SECRET; // ${endpoint.signingSecret ? 'the secret above' : 'ask an editor'}`,
    "const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');",
    '',
    `await fetch(${JSON.stringify(endpoint.url)}, {`,
    "  method: 'POST',",
    '  headers: {',
    "    'Content-Type': 'application/json',",
    "    'X-FlowForge-Timestamp': String(timestamp),",
    "    'X-FlowForge-Signature': `v1=${signature}`,",
    "    'Idempotency-Key': crypto.randomUUID(),",
    '  },',
    '  body,',
    '});',
  ].join('\n');
}

const smallButton = { minHeight: 36, fontSize: '0.75rem', flexShrink: 0 } as const;
const codeSx = {
  minWidth: 0,
  flex: 1,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  px: 1,
  py: 0.5,
  borderRadius: 1,
  bgcolor: 'action.hover',
  fontFamily: 'monospace',
} as const;

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outlined"
      size="small"
      aria-label={`Copy ${label}`}
      sx={smallButton}
      onClick={() =>
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

/** Webhook URLs, secrets and signing examples of the published version (T1, T2). */
export function WebhookPanel({
  workspaceId,
  workflowId,
  canManage,
}: {
  workspaceId: string;
  workflowId: string;
  canManage: boolean;
}) {
  const queries = useQueryClient();
  const key = ['webhooks', workspaceId, workflowId];
  const base = `/workspaces/${workspaceId}/workflows/${workflowId}/webhooks`;
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [example, setExample] = useState<'curl' | 'node'>('curl');
  const [message, setMessage] = useState('');
  const endpoints = useQuery({
    queryKey: key,
    queryFn: () => api<{ data: WebhookEndpoint[] }>(base),
  });
  if (!endpoints.data?.data.length) return null;

  async function rotate(nodeId: string) {
    if (!window.confirm('Senders using the current secret will be rejected. Rotate it?')) return;
    setMessage('');
    try {
      await api(`${base}/${encodeURIComponent(nodeId)}/rotate-secret`, { method: 'POST' });
      await queries.invalidateQueries({ queryKey: key });
      setShown((current) => ({ ...current, [nodeId]: true }));
      setMessage('Secret rotated. Update your senders.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request failed.');
    }
  }

  return (
    <Paper component="section" variant="outlined" aria-label="Webhooks" sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography variant="h3" component="h2">
          Webhooks
        </Typography>
        {message && (
          <Typography role="status" variant="body2">
            {message}
          </Typography>
        )}
        {endpoints.data.data.map((endpoint) => (
          <Stack key={endpoint.nodeId} spacing={1} sx={{ typography: 'body2' }}>
            <Typography variant="body2">
              <Box component="span" sx={{ fontWeight: 500 }}>
                {endpoint.nodeName}
              </Box>{' '}
              <Box component="span" sx={{ color: 'text.secondary' }}>
                · {endpoint.isActive ? 'Active' : 'Inactive (activate the workflow)'} · POST
                {endpoint.method !== 'POST' ? ` or ${endpoint.method}` : ''}
                {endpoint.requireSignature ? ' · signature required' : ' · no signature'}
              </Box>
            </Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Box component="code" sx={codeSx}>
                {endpoint.url}
              </Box>
              <CopyButton value={endpoint.url} label={`${endpoint.nodeName} URL`} />
            </Stack>
            {endpoint.signingSecret && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Box component="code" sx={codeSx}>
                  {shown[endpoint.nodeId] ? endpoint.signingSecret : '•'.repeat(24)}
                </Box>
                <Button
                  variant="outlined"
                  size="small"
                  sx={smallButton}
                  onClick={() =>
                    setShown((current) => ({
                      ...current,
                      [endpoint.nodeId]: !current[endpoint.nodeId],
                    }))
                  }
                >
                  {shown[endpoint.nodeId] ? 'Hide' : 'Show'} secret
                </Button>
                <CopyButton value={endpoint.signingSecret} label={`${endpoint.nodeName} secret`} />
                {canManage && (
                  <Button
                    variant="outlined"
                    size="small"
                    sx={smallButton}
                    onClick={() => void rotate(endpoint.nodeId)}
                  >
                    Rotate
                  </Button>
                )}
              </Stack>
            )}
            <details>
              <Box component="summary" sx={{ cursor: 'pointer' }}>
                Send a test request
              </Box>
              <Stack spacing={1} sx={{ mt: 1, alignItems: 'flex-start' }}>
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  aria-label="Example language"
                  value={example}
                  onChange={(_event, kind: 'curl' | 'node' | null) => kind && setExample(kind)}
                >
                  {(['curl', 'node'] as const).map((kind) => (
                    <ToggleButton key={kind} value={kind} sx={{ textTransform: 'none', py: 0.25 }}>
                      {kind === 'curl' ? 'cURL' : 'Node.js'}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                <Box
                  component="pre"
                  sx={{
                    m: 0,
                    p: 1.5,
                    width: '100%',
                    overflowX: 'auto',
                    borderRadius: 1,
                    bgcolor: 'action.hover',
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                  }}
                >
                  {example === 'curl' ? curlExample(endpoint) : nodeExample(endpoint)}
                </Box>
                <CopyButton
                  value={example === 'curl' ? curlExample(endpoint) : nodeExample(endpoint)}
                  label="example"
                />
              </Stack>
            </details>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
