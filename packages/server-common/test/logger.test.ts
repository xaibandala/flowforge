import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createLoggerOptions } from '../src/logger.js';

function captureLog(write: (logger: pino.Logger) => void): string {
  let output = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      output += String(chunk);
      callback();
    },
  });
  write(pino(createLoggerOptions('api', 'info'), stream));
  return output;
}

describe('logger', () => {
  it('redacts secrets in logged objects', () => {
    const line = captureLog((log) =>
      log.info({ body: { email: 'a@b.c', password: 'hunter2' } }, 'login attempt'),
    );
    expect(line).not.toContain('hunter2');
    expect(line).toContain('[Redacted]');
    expect(line).toContain('a@b.c');
  });

  it('tags every line with the service name', () => {
    const line = captureLog((log) => log.info('ready'));
    expect(JSON.parse(line)).toMatchObject({ service: 'api', msg: 'ready' });
  });
});
