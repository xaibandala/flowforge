import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { type Mailer, NodeError } from '@flowforge/node-sdk';
import nodemailer from 'nodemailer';
import { isPublicAddress } from '../adapters/safe-http/index.js';

const CONNECT_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 30_000;

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
}

function settingsOf(smtp: Record<string, string>): SmtpSettings {
  return {
    host: smtp['host'] ?? '',
    port: Number(smtp['port'] ?? 587),
    secure: smtp['secure'] === 'true',
    username: smtp['username'] ?? '',
    password: smtp['password'] ?? '',
  };
}

/**
 * Sends mail for the Send Email node and checks SMTP credentials (C6). Like the HTTP client
 * (R5), it resolves the host itself, refuses private addresses unless allowed, and connects to
 * the checked address while TLS still verifies the original host name.
 */
export class SmtpMailer implements Mailer {
  constructor(
    private readonly options: {
      allowPrivate: boolean;
      /** DEMO_MODE (R19): every message goes to this server (Mailpit), never the credential's. */
      sandbox?: { host: string; port: number; secure: boolean };
    },
  ) {}

  private async transport(smtp: Record<string, string>, timeoutMs: number) {
    const sandbox = this.options.sandbox;
    if (sandbox)
      return nodemailer.createTransport({
        ...sandbox,
        connectionTimeout: CONNECT_TIMEOUT_MS,
        greetingTimeout: CONNECT_TIMEOUT_MS,
        socketTimeout: timeoutMs,
      });
    const settings = settingsOf(smtp);
    let address = settings.host;
    if (!isIP(address)) {
      try {
        address = (await lookup(settings.host)).address;
      } catch {
        throw new NodeError('SMTP_HOST_NOT_FOUND', `Could not resolve ${settings.host}.`, true);
      }
    }
    if (!this.options.allowPrivate && !isPublicAddress(address))
      throw new NodeError(
        'SMTP_HOST_BLOCKED',
        `${settings.host} is a private or internal address, which is not allowed.`,
      );
    return nodemailer.createTransport({
      host: address,
      port: settings.port,
      secure: settings.secure,
      ...(settings.username ? { auth: { user: settings.username, pass: settings.password } } : {}),
      tls: { servername: isIP(settings.host) ? undefined : settings.host },
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: timeoutMs,
    });
  }

  async send(
    smtp: Record<string, string>,
    message: Parameters<Mailer['send']>[1],
    signal: AbortSignal,
  ): ReturnType<Mailer['send']> {
    const transport = await this.transport(smtp, SEND_TIMEOUT_MS);
    const abort = () => transport.close();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const info = await transport.sendMail(message);
      const addresses = (list: unknown) =>
        (Array.isArray(list) ? list : []).map((item) =>
          typeof item === 'string' ? item : String((item as { address?: string }).address),
        );
      return {
        messageId: String(info.messageId ?? ''),
        accepted: addresses(info.accepted),
        rejected: addresses(info.rejected),
      };
    } catch (error) {
      if (signal.aborted) throw signal.reason as Error;
      throw smtpError(error);
    } finally {
      signal.removeEventListener('abort', abort);
      transport.close();
    }
  }

  /** C6: connects and authenticates without sending anything. */
  async verify(smtp: Record<string, string>): Promise<{ ok: boolean; message: string }> {
    try {
      const transport = await this.transport(smtp, CONNECT_TIMEOUT_MS);
      try {
        await transport.verify();
        return { ok: true, message: 'Connected and signed in to the SMTP server.' };
      } finally {
        transport.close();
      }
    } catch (error) {
      return { ok: false, message: smtpError(error).message };
    }
  }
}

/** SMTP failures without echoing server banners that may quote credentials. */
function smtpError(error: unknown): NodeError {
  if (error instanceof NodeError) return error;
  const code = (error as { code?: string }).code ?? '';
  const responseCode = (error as { responseCode?: number }).responseCode;
  if (code === 'EAUTH')
    return new NodeError('SMTP_AUTH_FAILED', 'The SMTP server rejected the username or password.');
  if (code === 'EENVELOPE')
    return new NodeError('SMTP_REJECTED', 'The SMTP server rejected the sender or recipients.');
  if (responseCode && responseCode >= 500)
    return new NodeError('SMTP_REJECTED', `The SMTP server refused the message (${responseCode}).`);
  return new NodeError(
    'SMTP_UNAVAILABLE',
    `Could not reach the SMTP server${code ? ` (${code})` : ''}.`,
    true,
  );
}
