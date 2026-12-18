import { z } from 'zod';

/** One field of a credential form (api spec N2). */
export interface CredentialField {
  name: string;
  label: string;
  kind: 'text' | 'password' | 'number' | 'boolean';
  required: boolean;
  /** Secret values are redacted from outputs and logs (R7). */
  secret: boolean;
  description?: string;
}

export interface CredentialTypeDefinition {
  type: string;
  displayName: string;
  description: string;
  fields: readonly CredentialField[];
  /** Validates stored data; every value is kept as a string. */
  schema: z.ZodType<Record<string, string>>;
  /** Whether C6 can check it (SMTP connects and authenticates). */
  testable: boolean;
}

const text = (max = 500) => z.string().trim().min(1).max(max);
const optionalText = (max = 500) => z.string().trim().max(max).optional().default('');
const flag = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .default(false)
  .transform(String);

export const credentialTypes: readonly CredentialTypeDefinition[] = [
  {
    type: 'smtp',
    displayName: 'SMTP',
    description: 'Mail server for the Send Email node.',
    fields: [
      { name: 'host', label: 'Host', kind: 'text', required: true, secret: false },
      { name: 'port', label: 'Port', kind: 'number', required: true, secret: false },
      {
        name: 'secure',
        label: 'Use TLS from the start (port 465)',
        kind: 'boolean',
        required: false,
        secret: false,
        description: 'Leave off for STARTTLS on port 587.',
      },
      { name: 'username', label: 'Username', kind: 'text', required: false, secret: false },
      { name: 'password', label: 'Password', kind: 'password', required: false, secret: true },
      { name: 'fromAddress', label: 'From address', kind: 'text', required: true, secret: false },
    ],
    schema: z.object({
      host: text(253),
      port: z
        .union([z.number(), z.string()])
        .transform(Number)
        .pipe(z.number().int().min(1).max(65_535))
        .transform(String),
      secure: flag,
      username: optionalText(),
      password: optionalText(1000),
      fromAddress: z.email().max(320),
    }),
    testable: true,
  },
  {
    type: 'httpBasic',
    displayName: 'HTTP Basic Auth',
    description: 'Username and password sent by the HTTP Request node.',
    fields: [
      { name: 'username', label: 'Username', kind: 'text', required: true, secret: false },
      { name: 'password', label: 'Password', kind: 'password', required: true, secret: true },
    ],
    schema: z.object({ username: text(), password: text(1000) }),
    testable: false,
  },
  {
    type: 'httpBearer',
    displayName: 'Bearer Token',
    description: 'Authorization: Bearer token for the HTTP Request node.',
    fields: [{ name: 'token', label: 'Token', kind: 'password', required: true, secret: true }],
    schema: z.object({ token: text(4000) }),
    testable: false,
  },
  {
    type: 'httpHeader',
    displayName: 'API Key Header',
    description: 'A header such as X-API-Key sent by the HTTP Request node.',
    fields: [
      { name: 'headerName', label: 'Header name', kind: 'text', required: true, secret: false },
      { name: 'value', label: 'Value', kind: 'password', required: true, secret: true },
    ],
    schema: z.object({
      headerName: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, 'Enter a valid header name'),
      value: text(4000),
    }),
    testable: false,
  },
];

const byType = new Map(credentialTypes.map((definition) => [definition.type, definition]));

export function getCredentialType(type: string): CredentialTypeDefinition | undefined {
  return byType.get(type);
}

/** Names of the secret fields of a type. */
export function secretFields(type: string): string[] {
  return (byType.get(type)?.fields ?? [])
    .filter((field) => field.secret)
    .map((field) => field.name);
}
