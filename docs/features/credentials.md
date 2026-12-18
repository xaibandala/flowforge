# Credentials

A **credential** stores a password or token that nodes use: SMTP for **Send Email**, and HTTP Basic, Bearer token or an API key header for **HTTP Request**. Credentials belong to a workspace. Editors, Admins and Owners can manage them; Viewers can see their names.

## Adding and using one

1. Open **Credentials**, choose **Add credential**, pick the type and fill in the fields. Saved values are encrypted and are never shown again.
2. In the editor, select a node that accepts a credential. The **Credentials** panel lists the workspace's credentials of a fitting type; choose one.
3. Publishing checks that every bound credential exists and has a type the node accepts.

To change a credential, choose **Edit** and type only the fields you want to replace; fields left empty keep their stored value. **Test** connects and signs in to an SMTP server without sending mail (HTTP types are checked when a node uses them). A credential used by a draft or published workflow cannot be deleted; the message names those workflows.

## Types

| Type            | Fields                                                           | Used by      |
| --------------- | ---------------------------------------------------------------- | ------------ |
| SMTP            | host, port, TLS on connect, username, **password**, from address | Send Email   |
| HTTP Basic Auth | username, **password**                                           | HTTP Request |
| Bearer Token    | **token**                                                        | HTTP Request |
| API Key Header  | header name, **value**                                           | HTTP Request |

Secret fields are in bold. The list also appears on the Credentials page under **Integrations**, and through `GET /api/v1/credential-types` (N2).

## What protects them

- AES-256-GCM with a key version per row; `pnpm reencrypt` moves everything to a new key.
- The API never returns values; only the worker decrypts, for nodes of the same workspace.
- Secret values are replaced with `[REDACTED]` in stored outputs, logs, errors and live events.
- SMTP servers on private addresses are refused unless `CREDENTIAL_SMTP_ALLOW_PRIVATE=true` (local Mailpit). In `DEMO_MODE`, Send Email delivers to the mail sandbox whatever the credential says.

Design and tests: [ADR-0008](../architecture/decisions/0008-credential-encryption-and-redaction.md), [security.md](../security/security.md#credentials-phase-12-risk-r7). Endpoints C1–C6: [api-specification.md](../api/api-specification.md).
