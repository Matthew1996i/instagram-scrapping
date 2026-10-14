import { resolve } from 'node:path';
export const mailLogoCid = 'lince-logo@stellavia.com.br';
export const mailLogoAttachment = () => ({
  filename: 'lince-symbol.png',
  path: resolve(__dirname, '../assets/lince-symbol.png'),
  cid: mailLogoCid,
  contentType: 'image/png',
  contentDisposition: 'inline' as const,
});
