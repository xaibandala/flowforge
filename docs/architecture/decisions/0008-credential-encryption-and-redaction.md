# ADR-0008: Credential Encryption, Worker-only Decryption and Redaction

- Status: Accepted
- Date: 2026-12-18
- Context: risk R7, Phase 12

## Context

Credentials (SMTP passwords, API tokens) are typed in the browser, stored, and used by nodes. They can leak through API responses, node outputs, logs, events, Redis jobs, error messages, or a database dump.

## Decision

- **Encryption.** AES-256-GCM with a random IV per write. Ciphertext, IV, tag and key version are separate columns. The keyring holds the current key (`ENCRYPTION_KEY`, `ENCRYPTION_KEY_VERSION`) and earlier ones (`ENCRYPTION_PREVIOUS_KEYS`). `pnpm reencrypt` moves stored secrets to the current key, so an old key can be retired.
- **Write-only API.** The API validates and encrypts, but never returns values. Editing shows which fields are set; empty fields keep their value.
- **Worker-only use.** Jobs carry execution IDs only. The worker decrypts a credential when a node asks for it, and only for the execution's own workspace.
- **Redaction.** When a credential is resolved, its secret values, their URL-encoded and JSON-escaped forms, and the HTTP Basic header value are registered for that execution. Everything stored or emitted (node output, variables, errors, logs, events) passes through the redactor first.
- **Proof.** An integration test sends a known token to an echo server and a known SMTP password to a server that quotes it back, then searches every row of the execution and every Redis key of the run for the values.

## Consequences

- A database dump or a Redis snapshot alone reveals no secrets. The key must be backed up separately.
- Redaction is string matching: a node that transforms a secret in other ways (for example hashing it) would not be caught. The built-in nodes do not.
- Values shorter than 4 characters are not redacted, because replacing them would break ordinary text.
