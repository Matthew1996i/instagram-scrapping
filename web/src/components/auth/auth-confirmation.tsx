import Link from 'next/link';
import { ArrowRight, Check, MailCheck } from 'lucide-react';

export const AuthConfirmation = ({ emailSent }: { emailSent: boolean }) => (
  <div className="auth-confirmation" role="status" aria-live="polite">
    <span className="auth-confirmation-icon" aria-hidden="true">
      {emailSent ? <MailCheck size={24} /> : <Check size={24} />}
    </span>
    <span className="eyebrow">{emailSent ? 'CONFIRA SUA CAIXA DE ENTRADA' : 'TUDO PRONTO'}</span>
    <h1 id="auth-title">{emailSent ? 'E-mail enviado.' : 'Senha atualizada.'}</h1>
    <p className="auth-description">{emailSent
      ? 'Enviamos o link de recuperação para o e-mail informado. Confira também a pasta de spam.'
      : 'Entre com sua nova senha para continuar no seu espaço.'}</p>
    <Link href="/login" className="auth-submit">Ir para o login<ArrowRight size={16} /></Link>
  </div>
);
