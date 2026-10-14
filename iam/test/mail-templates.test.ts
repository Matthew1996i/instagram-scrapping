import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { buildMailContent } from '../src/mail-templates';
import { mailLogoAttachment } from '../src/mail-assets';

test('recovery email contains its expiry, matching text and HTML links, and the Lince identity', async () => {
  const content = buildMailContent('reset', 'https://lince.stellavia.com.br', 'safe-token');
  assert.match(content.subject, /Recupere sua senha/);
  assert.match(content.html, /Definir nova senha/);
  assert.match(content.text, /30 minutos.*única vez/);
  const link = 'https://lince.stellavia.com.br/reset-password#safe-token';
  assert.ok(content.html.includes(`href="${link}"`));
  assert.ok(content.text.includes(link));
  assert.match(content.html, /src="cid:lince-logo@stellavia.com.br"/);
  assert.ok(!content.html.includes('localhost:3002/branding')); 
  const sent = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from: 'noreply@stellavia.com.br', to: 'user@example.test', ...content, attachments: [mailLogoAttachment()] });
  const mime = sent.message.toString();
  assert.match(mime, /multipart\/alternative/);
  assert.match(mime, /Content-Type: text\/plain/);
  assert.match(mime, /Content-Type: text\/html/);
  assert.match(mime, /Content-ID: <lince-logo@stellavia.com.br>/);
  assert.match(mime, /Content-Type: image\/png/);
});

test('workspace invitation escapes untrusted names and keeps its link fragment separate', () => {
  const workspace = '<img src=x onerror="alert(1)"> & Equipe';
  const content = buildMailContent('invitation', 'https://lince.stellavia.com.br', 'token&value', workspace);
  assert.ok(content.text.includes(workspace));
  assert.ok(content.html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Equipe'));
  assert.ok(!content.html.includes('<img src=x'));
  assert.match(content.html, /workspace-invitation#token%26value/);
  assert.match(content.text, /sete dias/);
  assert.match(content.text, /e-mail que recebeu este convite/);
  assert.match(content.html, /Ver convite/);
});
