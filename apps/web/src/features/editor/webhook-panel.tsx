import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="min-h-9 rounded border px-2 text-xs"
      aria-label={`Copy ${label}`}
      onClick={() =>
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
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
    <section aria-label="Webhooks" className="space-y-4 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">Webhooks</h2>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {endpoints.data.data.map((endpoint) => (
        <div key={endpoint.nodeId} className="space-y-2 text-sm">
          <p>
            <span className="font-medium">{endpoint.nodeName}</span>{' '}
            <span className="text-muted-foreground">
              · {endpoint.isActive ? 'Active' : 'Inactive (activate the workflow)'} · POST
              {endpoint.method !== 'POST' ? ` or ${endpoint.method}` : ''}
              {endpoint.requireSignature ? ' · signature required' : ' · no signature'}
            </span>
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">
              {endpoint.url}
            </code>
            <CopyButton value={endpoint.url} label={`${endpoint.nodeName} URL`} />
          </div>
          {endpoint.signingSecret && (
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">
                {shown[endpoint.nodeId] ? endpoint.signingSecret : '•'.repeat(24)}
              </code>
              <button
                type="button"
                className="min-h-9 rounded border px-2 text-xs"
                onClick={() =>
                  setShown((current) => ({
                    ...current,
                    [endpoint.nodeId]: !current[endpoint.nodeId],
                  }))
                }
              >
                {shown[endpoint.nodeId] ? 'Hide' : 'Show'} secret
              </button>
              <CopyButton value={endpoint.signingSecret} label={`${endpoint.nodeName} secret`} />
              {canManage && (
                <button
                  type="button"
                  className="min-h-9 rounded border px-2 text-xs"
                  onClick={() => void rotate(endpoint.nodeId)}
                >
                  Rotate
                </button>
              )}
            </div>
          )}
          <details>
            <summary className="cursor-pointer">Send a test request</summary>
            <div className="mt-2 space-y-2">
              <div role="group" aria-label="Example language" className="flex gap-2">
                {(['curl', 'node'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={example === kind}
                    className="min-h-9 rounded border px-2 text-xs aria-pressed:bg-accent"
                    onClick={() => setExample(kind)}
                  >
                    {kind === 'curl' ? 'cURL' : 'Node.js'}
                  </button>
                ))}
              </div>
              <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">
                {example === 'curl' ? curlExample(endpoint) : nodeExample(endpoint)}
              </pre>
              <CopyButton
                value={example === 'curl' ? curlExample(endpoint) : nodeExample(endpoint)}
                label="example"
              />
            </div>
          </details>
        </div>
      ))}
    </section>
  );
}
