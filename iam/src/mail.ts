import nodemailer from 'nodemailer';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildMailContent } from './mail-templates';
import { mailLogoAttachment } from './mail-assets';

export function resetMailer() {
  return createMailer('reset');
}
export function invitationMailer() {
  return createMailer('invitation');
}
function createMailer(kind: 'reset' | 'invitation') {
  const origin = process.env.WEB_PUBLIC_URL || 'http://localhost:3002';
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid WEB_PUBLIC_URL');
  const smtp = process.env.SMTP_HOST;
  if (!smtp && process.env.NODE_ENV === 'production') return undefined;
  const transport = smtp ? nodemailer.createTransport({ host: smtp, port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', requireTLS: process.env.SMTP_SECURE !== 'true',
    ...(process.env.SMTP_TLS_CA_FILE || process.env.SMTP_TLS_SERVERNAME ? { tls: {
      ...(process.env.SMTP_TLS_CA_FILE ? { ca: readFileSync(process.env.SMTP_TLS_CA_FILE) } : {}),
      ...(process.env.SMTP_TLS_SERVERNAME ? { servername: process.env.SMTP_TLS_SERVERNAME } : {}),
    } } : {}),
    ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } } : {}) })
    : nodemailer.createTransport({ streamTransport: true, buffer: true });
  return async (email: string, token: string, workspace?: string) => {
    // Tokens remain in fragments, outside access logs and referrer headers.
    const content = buildMailContent(kind, url.origin, token, workspace);
    const sent = await transport.sendMail({ from: process.env.SMTP_FROM || 'Lince <noreply@stellavia.com.br>', to: email, ...content, attachments: [mailLogoAttachment()] });
    if (!smtp) {
      const directory = resolve('data/mail'); await mkdir(directory, { recursive: true, mode: 0o700 });
      if (!('message' in sent) || (!Buffer.isBuffer(sent.message) && typeof sent.message !== 'string')) throw new Error('Email preview unavailable');
      await writeFile(resolve(directory, `${randomUUID()}.eml`), sent.message, { mode: 0o600 });
    }
  };
}
