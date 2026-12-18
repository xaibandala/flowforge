import type { ServiceName } from '@flowforge/shared-types';
import { pino, type Logger, type LoggerOptions } from 'pino';

/**
 * Log paths that may contain secrets. pino replaces them with "[Redacted]"
 * before a line is written (risk R7).
 */
export const REDACTED_LOG_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["proxy-authorization"]',
  'req.headers["x-api-key"]',
  'req.headers["x-flowforge-signature"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.signingSecret',
  '*.apiKey',
  '*.authorization',
  '*.ciphertext',
];

export function createLoggerOptions(service: ServiceName, level: string): LoggerOptions {
  return {
    level,
    base: { service },
    redact: { paths: REDACTED_LOG_PATHS, censor: '[Redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
}

export function createLogger(service: ServiceName, level: string): Logger {
  return pino(createLoggerOptions(service, level));
}

export type { Logger };
