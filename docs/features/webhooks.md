# Webhooks

A **Webhook Trigger** node lets another system start a workflow with an HTTP request. This page covers setup, the request format, how to sign requests, and how FlowForge checks them.

## Setting up

1. Add a **Webhook Trigger** node. In its settings choose the HTTP method (POST is always accepted as well) and whether a signature is required. Require one for anything that is not a throwaway test.
2. **Publish.** Publishing creates the endpoint, so the editor's **Webhooks** panel now shows its URL and, for members who can publish, its signing secret.
3. **Activate** the workflow. Until then, and after **Deactivate** or archiving, the URL answers `404`.

The URL and secret stay the same when you publish new versions, so senders never need reconfiguring. **Rotate** in the Webhooks panel replaces the secret at once; requests signed with the old one are rejected from then on.

## Sending a request

```
POST /api/v1/webhooks/{publicId}
Content-Type: application/json
X-FlowForge-Timestamp: 1800000000
X-FlowForge-Signature: v1=43e6dc35...
Idempotency-Key: order-1234        (optional)

{"hello":"world"}
```

- **Body:** up to 1 MB. JSON (`application/json`, `*+json`) and form bodies (`application/x-www-form-urlencoded`) are parsed into objects; any other body is passed as text; an empty body is `null`.
- **Answer:** `202 Accepted` with `{ "data": { "executionId": "..." } }` once the run is queued. FlowForge never waits for the run itself.
- **Idempotency-Key** (1–255 characters): sending the same key again returns `202` with the **original** `executionId` and starts nothing. Use it when your sender retries.

The workflow receives `{ body, headers, query }` as the trigger output. `Authorization`, `Cookie`, `Proxy-Authorization`, `X-API-Key` and the signature header are removed before the data is stored.

## Signing

```
signature = hex( HMAC-SHA256( secret, timestamp + "." + rawBody ) )
X-FlowForge-Signature: v1=<signature>
X-FlowForge-Timestamp: <timestamp>   (Unix seconds)
```

Sign the **exact bytes** you send. Re-serializing the JSON after signing changes the bytes and breaks the signature.

### cURL

```bash
SECRET='whsec_...'
BODY='{"hello":"world"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -X POST 'https://flowforge.example/api/v1/webhooks/<publicId>' \
  -H 'Content-Type: application/json' \
  -H "X-FlowForge-Timestamp: $TS" \
  -H "X-FlowForge-Signature: v1=$SIG" \
  -d "$BODY"
```

### Node.js

```js
import { createHmac } from 'node:crypto';

const body = JSON.stringify({ hello: 'world' });
const timestamp = Math.floor(Date.now() / 1000);
const secret = process.env.FLOWFORGE_WEBHOOK_SECRET;
const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

await fetch('https://flowforge.example/api/v1/webhooks/<publicId>', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-FlowForge-Timestamp': String(timestamp),
    'X-FlowForge-Signature': `v1=${signature}`,
    'Idempotency-Key': crypto.randomUUID(),
  },
  body,
});
```

The editor's Webhooks panel shows both examples with your endpoint's URL and secret filled in.

## How a request is checked

In this order (api spec T3, risk R13):

| Check                                                                                              | Failure                      |
| -------------------------------------------------------------------------------------------------- | ---------------------------- |
| Endpoint exists, is active, and its workflow is `ACTIVE` with a published version                  | `404 NOT_FOUND`              |
| Method is POST or the node's method                                                                | `405 METHOD_NOT_ALLOWED`     |
| At most 120 requests per minute per endpoint                                                       | `429 RATE_LIMITED`           |
| Body at most 1 MB (checked while reading, before anything is buffered)                             | `413 PAYLOAD_TOO_LARGE`      |
| Timestamp present and within 5 minutes of the server clock                                         | `401 TIMESTAMP_OUT_OF_RANGE` |
| Signature matches (constant-time comparison; several `v1=` values separated by commas are allowed) | `401 INVALID_SIGNATURE`      |
| Body is valid JSON when sent as JSON                                                               | `400 VALIDATION_ERROR`       |

The two signature checks run only when the node requires a signature.

## Implementation notes

- Signing secrets are stored encrypted (AES-256-GCM with `ENCRYPTION_KEY`, see [security.md](../security/security.md)). The public ID is 32 random URL-safe characters, separate from the database ID.
- The intake route reads the raw body with its own middleware, registered before Nest's JSON parser, because the signature is over raw bytes.
- Idempotency uses `executions.dedupe_key` = `wh:{endpointId}:{sha256(key)}` with the `(workflow_id, dedupe_key)` unique constraint, so two simultaneous requests with one key still create one execution.
- Endpoints are created on the first publish (inactive) so the URL can be copied before activation. Endpoints whose node was removed are switched off but kept, so re-adding a node with the same ID gets its old URL back.
- Code: `apps/api/src/modules/webhooks`. Tests: `apps/api/test/webhooks.test.ts` (signatures, header stripping, body parsing) and `apps/api/test/webhooks.integration.test.ts` (intake end to end).
