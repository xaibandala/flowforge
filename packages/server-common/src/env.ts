import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

/**
 * Environment variables shared by api and worker. The process refuses to start
 * when any value is missing or invalid (docs/architecture/system-architecture.md §7).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.url(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /**
   * Behind a reverse proxy on a private network (Caddy in docker-compose.prod.yml): take the
   * client IP from X-Forwarded-For, so rate limits and audit entries see real clients.
   */
  TRUST_PROXY: z.stringbool().default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DEMO_MODE: z.stringbool().default(false),
  /** DEMO_MODE: hosts the HTTP Request node may call (subdomains included). */
  DEMO_HTTP_ALLOWLIST: z
    .string()
    .default('httpbin.org,jsonplaceholder.typicode.com,api.github.com,example.com')
    .transform((value) =>
      value
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    ),
  /**
   * DEMO_MODE: the mail sandbox (Mailpit) Send Email always delivers to, so account mail can use
   * a real provider in SMTP_* while workflow mail never leaves the server. Defaults to SMTP_*.
   */
  DEMO_SMTP_HOST: z.string().min(1).optional(),
  DEMO_SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  /** DEMO_MODE: executions a workspace may start in 24 hours. */
  DEMO_EXECUTIONS_PER_DAY: z.coerce.number().int().min(1).default(200),
  /** Finished executions older than this are deleted (R9). 0 keeps them forever. */
  EXECUTION_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(30),

  DATABASE_URL: z.string().startsWith('mysql://', 'DATABASE_URL must be a mysql:// URL'),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, 'REDIS_URL must be a redis:// or rediss:// URL'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  /** 32 bytes, base64. Encrypts stored secrets (R7). Required in production; see secrets.ts. */
  ENCRYPTION_KEY: z.string().optional(),
  // Empty in .env means unset.
  ENCRYPTION_KEY_VERSION: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(1).max(32_767).optional(),
  ),
  ENCRYPTION_PREVIOUS_KEYS: z.string().optional(),

  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('FlowForge <no-reply@flowforge.local>'),
  /**
   * Lets SMTP credentials point at private or loopback hosts (a local Mailpit). Off by default:
   * otherwise a credential could reach internal services (SSRF, R5).
   */
  CREDENTIAL_SMTP_ALLOW_PRIVATE: z.stringbool().default(false),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  /** BullMQ key prefix. Tests use their own so a running dev worker never takes their jobs. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[\w:-]{1,40}$/)
    .default('ff:bull'),
});

export type Env = z.infer<typeof envSchema>;

export class InvalidEnvironmentError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'InvalidEnvironmentError';
  }
}

/**
 * Validates environment variables. Error messages name the variable and the rule,
 * never the value, so secrets are not printed.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new InvalidEnvironmentError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

/**
 * Loads the nearest `.env` file from `startDir` upwards, if one exists.
 * Variables already set in the process environment are not overwritten.
 * In production, configuration comes from the real environment and no file is needed.
 */
export function loadDotEnvFile(startDir: string = process.cwd()): string | undefined {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Loads `.env` (when present) and validates the process environment. */
export function loadEnv(): Env {
  loadDotEnvFile();
  return parseEnv(process.env);
}
