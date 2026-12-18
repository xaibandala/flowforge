import { type NodeExecutor, NodeError } from '@flowforge/node-sdk';
import { MAX_EMAIL_RECIPIENTS } from '../definitions/index.js';
import { invalidInput, toText } from './shared.js';

interface SendEmailConfig {
  to: unknown;
  cc?: unknown;
  bcc?: unknown;
  replyTo?: unknown;
  subject: unknown;
  text?: unknown;
  html?: unknown;
}

// Deliberately simple: the SMTP server is the final judge; this stops obvious mistakes and
// header injection (no whitespace, commas or angle brackets inside an address).
const ADDRESS = /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/;

/** `"a@x.com, b@y.com"`, `["a@x.com"]` or empty → validated list. */
export function addressList(value: unknown, field: string): string[] {
  if (value === undefined || value === null || value === '') return [];
  const items = Array.isArray(value) ? value.map(toText) : toText(value).split(/[,;]/);
  const addresses = items.map((item) => item.trim()).filter(Boolean);
  for (const address of addresses)
    if (!ADDRESS.test(address) || address.length > 320)
      throw invalidInput(`"${address}" in ${field} is not a valid email address.`);
  return addresses;
}

/**
 * Sends one email with the bound SMTP credential (Phase 12). Output:
 * `{ messageId, accepted, rejected }`. Connection and server errors are retryable.
 */
export const sendEmail: NodeExecutor<SendEmailConfig> = {
  type: 'sendEmail',
  async execute({ config, credentials, mailer, signal, log }) {
    const to = addressList(config.to, 'To');
    const cc = addressList(config.cc, 'Cc');
    const bcc = addressList(config.bcc, 'Bcc');
    const replyTo = addressList(config.replyTo, 'Reply-To');
    if (!to.length) throw invalidInput('Add at least one recipient.');
    if (to.length + cc.length + bcc.length > MAX_EMAIL_RECIPIENTS)
      throw invalidInput(`An email can have at most ${MAX_EMAIL_RECIPIENTS} recipients.`);
    if (replyTo.length > 1) throw invalidInput('Reply-To takes one address.');
    const subject = toText(config.subject ?? '')
      .replace(/[\r\n]+/g, ' ')
      .trim();
    if (!subject) throw invalidInput('Enter a subject.');
    const text = config.text === undefined || config.text === '' ? undefined : toText(config.text);
    const html = config.html === undefined || config.html === '' ? undefined : toText(config.html);
    if (!text && !html) throw invalidInput('Enter a text or HTML body.');

    const smtp = await credentials.get('smtp');
    if (smtp?.type !== 'smtp')
      throw new NodeError('INVALID_CREDENTIAL', 'Choose an SMTP credential.');
    const result = await mailer.send(
      smtp.data,
      {
        from: smtp.data['fromAddress'] ?? '',
        to,
        ...(cc.length ? { cc } : {}),
        ...(bcc.length ? { bcc } : {}),
        ...(replyTo[0] ? { replyTo: replyTo[0] } : {}),
        subject,
        ...(text ? { text } : {}),
        ...(html ? { html } : {}),
      },
      signal,
    );
    log.info(`Email sent to ${result.accepted.length} recipient(s).`);
    return { kind: 'success', output: result };
  },
};
