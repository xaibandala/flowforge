/** A rendered email. Every message has a plain-text part for clients that block HTML. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout(
  paragraphs: string[],
  action: { label: string; url: string },
  footer: string,
): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join('');
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2937;max-width:520px;margin:0 auto;padding:24px">
<p style="font-weight:600;font-size:18px;margin:0 0 24px">FlowForge</p>${body}
<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(action.label)}</a></p>
<p style="font-size:13px;color:#6b7280">${escapeHtml(footer)}</p>
<p style="font-size:13px;color:#6b7280">If the button does not work, open this link: ${escapeHtml(action.url)}</p></body></html>`;
}

export function verificationEmail(to: string, name: string, url: string): MailMessage {
  const lines = [
    `Hi ${name},`,
    'Confirm your email address to finish setting up your FlowForge account.',
  ];
  const footer =
    'This link expires in 24 hours. If you did not create an account, ignore this email.';
  return {
    to,
    subject: 'Confirm your email address',
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'Confirm email', url }, footer),
  };
}

export function passwordResetEmail(to: string, name: string, url: string): MailMessage {
  const lines = [`Hi ${name},`, 'Someone asked to reset the password for your FlowForge account.'];
  const footer =
    'This link expires in 1 hour. If you did not ask for this, ignore this email; your password stays the same.';
  return {
    to,
    subject: 'Reset your password',
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'Reset password', url }, footer),
  };
}

export function invitationEmail(
  to: string,
  inviterName: string,
  workspaceName: string,
  role: string,
  url: string,
): MailMessage {
  const lines = [
    `${inviterName} invited you to join the "${workspaceName}" workspace on FlowForge as ${role.toLowerCase()}.`,
  ];
  const footer = 'This invitation expires in 7 days.';
  return {
    to,
    subject: `Join ${workspaceName} on FlowForge`,
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'View invitation', url }, footer),
  };
}
