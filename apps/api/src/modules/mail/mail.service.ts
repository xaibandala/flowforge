import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Env } from '@flowforge/server-common';
import nodemailer, { type Transporter } from 'nodemailer';
import { ENV } from '../../infrastructure/infrastructure.module.js';
import type { MailMessage } from './mail-templates.js';

/** Sends transactional email over SMTP (Mailpit in development). */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } : undefined,
    });
  }

  /** Builds a link into the web app, e.g. `/verify-email?token=...`. */
  appUrl(path: string, query: Record<string, string> = {}): string {
    const url = new URL(path, this.env.APP_URL);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    return url.toString();
  }

  /**
   * Sends a message. Failures are logged, not thrown: a mail outage must not fail
   * registration or invitations. The user can ask for the email again.
   */
  async send(message: MailMessage): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.env.MAIL_FROM, ...message });
      return true;
    } catch (error) {
      this.logger.error({ err: error, subject: message.subject }, 'Failed to send email');
      return false;
    }
  }
}
