import { mailLogoCid } from './mail-assets';
export type MailKind = 'reset' | 'invitation';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));

export const buildMailContent = (kind: MailKind, origin: string, token: string, workspace = 'seu workspace') => {
  const link = `${origin}/${kind === 'reset' ? 'reset-password' : 'workspace-invitation'}#${encodeURIComponent(token)}`;
  const reset = kind === 'reset';
  const subject = reset ? 'Recupere sua senha — Lince' : 'Convite para workspace — Lince';
  const preheader = reset ? 'Crie uma nova senha para sua conta no Lince.' : `Você foi convidado para ${workspace}.`;
  const title = reset ? 'Recupere seu acesso.' : 'Um novo espaço para trabalhar.';
  const description = reset
    ? 'Recebemos uma solicitação para recuperar o acesso à sua conta. Use o botão abaixo para definir uma nova senha.'
    : `Você recebeu um convite para participar de ${workspace} no Lince.`;
  const action = reset ? 'Definir nova senha' : 'Ver convite';
  const expiry = reset ? 'Este link expira em 30 minutos e pode ser usado uma única vez.' : 'Este convite expira em sete dias.';
  const guidance = reset
    ? 'Se você não solicitou essa alteração, ignore este e-mail. Sua senha atual continua válida.'
    : 'Entre com o e-mail que recebeu este convite, ou crie sua conta, para participar do workspace.';
  const text = `${title}\n\n${description}\n\n${action}:\n${link}\n\n${expiry}\n\n${guidance}\n\nLince\n${origin}\nMensagem automática. Este endereço não recebe respostas.`;
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f4f6f8;color:#181e27;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8"><tr><td align="center" style="padding:32px 16px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 8px 24px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px"><img src="cid:${mailLogoCid}" width="32" height="32" alt="" style="display:block;border:0"></td>
<td style="font-size:28px;font-weight:700;letter-spacing:-1px;color:#181e27">Lince</td></tr></table></td></tr>
<tr><td style="background:#fff;border:1px solid #e2e4e7;border-radius:12px;padding:32px">
<p style="margin:0 0 12px;color:#245ae8;font-size:11px;font-weight:700;letter-spacing:1px">${reset ? 'SUA CONTA' : 'CONVITE DE WORKSPACE'}</p>
<h1 style="margin:0 0 18px;font-size:28px;line-height:1.2;letter-spacing:-.7px;color:#181e27">${title}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.7;color:#566170">${escapeHtml(description)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#245ae8" style="border-radius:7px;mso-padding-alt:14px 24px">
<a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 24px;font-size:14px;font-weight:700;line-height:20px;color:#fff;text-decoration:none;border-radius:7px">${action}</a>
</td></tr></table>
<p style="margin:14px 0 24px;font-size:12px;line-height:1.6;color:#6b7077">${expiry}</p>
<p style="margin:0 0 24px;font-size:14px;line-height:1.7;color:#566170">${guidance}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #e2e4e7;padding-top:20px">
<p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#6b7077">Se o botão não abrir, copie este link no navegador:</p>
<a href="${escapeHtml(link)}" style="font-size:12px;line-height:1.7;color:#245ae8;word-break:break-all;overflow-wrap:anywhere">${escapeHtml(link)}</a>
</td></tr></table></td></tr>
<tr><td align="center" style="padding:24px 8px 0;font-size:11px;line-height:1.8;color:#6b7077">
<strong style="color:#566170">Observe. Entenda. Evolua.</strong><br>
Mensagem automática do Lince. Este endereço não recebe respostas.<br>
<a href="${escapeHtml(origin)}" style="color:#566170;text-decoration:none">Acessar o Lince</a>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { subject, text, html };
};
