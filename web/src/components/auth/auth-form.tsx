'use client';
import Link from 'next/link';
import { AuthStory } from './auth-story';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import type { AuthMode } from '@/services/auth/auth.types';
import { PasswordChecklist } from './password-checklist';
import { useAuthForm } from './use-auth-form';

const copy = {
  login: { eyebrow: 'SEU ESPAÇO DE ANÁLISE', title: 'Bom ter você de volta.', description: 'Entre para acompanhar os perfis da sua conta.', button: 'Entrar na minha conta' },
  register: { eyebrow: 'COMECE POR AQUI', title: 'Crie seu espaço.', description: 'Uma conta para organizar seus perfis e acompanhar cada resultado.', button: 'Criar minha conta' },
  'forgot-password': { eyebrow: 'RECUPERE SEU ACESSO', title: 'Esqueceu sua senha?', description: 'Informe o e-mail da sua conta. Enviaremos um link para criar uma nova senha.', button: 'Enviar link de recuperação' },
  'reset-password': { eyebrow: 'UM NOVO COMEÇO', title: 'Escolha uma nova senha.', description: 'Use uma senha com pelo menos 12 caracteres para proteger sua conta.', button: 'Atualizar minha senha' },
};
export function AuthForm({ mode }: { mode: AuthMode }) {
  const { state, action, pending, showPassword, togglePassword, token, values, onChange, onSubmit, fieldErrors } = useAuthForm(mode), content = copy[mode];
  const hasPassword = mode !== 'forgot-password', hasConfirmation = mode === 'register' || mode === 'reset-password';
  return <main id="main-content" className="auth-page">
    <AuthStory />
    <section className="auth-form-panel" aria-labelledby="auth-title"><div className="auth-form-content">
      <span className="eyebrow">{content.eyebrow}</span><h1 id="auth-title">{content.title}</h1><p className="auth-description">{content.description}</p>
      {state.message ? <div className="auth-success" role="status"><Check size={20} /><p>{mode === 'forgot-password' ? 'Verifique sua caixa de entrada.' : 'Sua senha foi atualizada.'}</p><Link href="/login" className="auth-submit">Voltar para o login<ArrowRight size={16} /></Link></div> : <form action={action} onSubmit={onSubmit} noValidate className="auth-form" aria-busy={pending}>
        {mode === 'register' && <div className="auth-control"><label htmlFor="auth-name">Seu nome<input id="auth-name" name="name" onChange={onChange} aria-invalid={Boolean(fieldErrors.name)} aria-describedby="auth-name-error" autoComplete="name" placeholder="Como podemos chamar você?" maxLength={100} required disabled={pending} /></label>
          {fieldErrors.name && <p id="auth-name-error" className="auth-error">{fieldErrors.name}</p>}</div>}
        {mode !== 'reset-password' && <div className="auth-control"><label htmlFor="auth-email">E-mail<input id="auth-email" name="email" onChange={onChange} aria-invalid={Boolean(fieldErrors.email)} aria-describedby="auth-email-error" type="email" autoComplete="email" placeholder="voce@empresa.com" maxLength={254} required disabled={pending} /></label>
          {fieldErrors.email && <p id="auth-email-error" className="auth-error">{fieldErrors.email}</p>}</div>}
        {hasPassword && <div className="auth-control"><div className="auth-field"><span className="auth-label-row"><label htmlFor="auth-password">Senha</label>{mode === 'login' && <Link href="/forgot-password">Esqueci minha senha</Link>}</span><span className="auth-password"><input id="auth-password" name="password" onChange={onChange} aria-invalid={Boolean(fieldErrors.password)} aria-describedby="auth-password-error auth-password-guidance" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} maxLength={128} placeholder={mode === 'login' ? 'Sua senha' : 'Pelo menos 12 caracteres'} required disabled={pending} /><button type="button" onClick={togglePassword} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></div>
          {fieldErrors.password && <p id="auth-password-error" className="auth-error">{fieldErrors.password}</p>}</div>}
        {hasConfirmation && <PasswordChecklist password={values.password} confirmation={values.confirmPassword} />}
        {hasConfirmation && <div className="auth-control"><label htmlFor="auth-confirm">Confirme a senha<input id="auth-confirm" name="confirmPassword" onChange={onChange} aria-invalid={Boolean(fieldErrors.confirmPassword)} aria-describedby="auth-confirm-error" type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Repita sua senha" minLength={12} maxLength={128} required disabled={pending} /></label>
          {fieldErrors.confirmPassword && <p id="auth-confirm-error" className="auth-error">{fieldErrors.confirmPassword}</p>}</div>}
        {mode === 'reset-password' && <><input type="hidden" name="token" value={token} />{!token && <p className="auth-error" role="alert">Abra o link recebido por e-mail. <Link href="/forgot-password">Solicitar um novo link</Link></p>}</>}
        <button className="auth-submit" type="submit" disabled={pending || (mode === 'reset-password' && !token)}>{pending ? 'Aguarde…' : content.button}<ArrowRight size={16} /></button>
      </form>}
      <div className="auth-footer">{mode === 'login' ? <>Ainda não tem uma conta? <Link href="/register">Criar conta</Link></> : mode === 'register' ? <>Já tem uma conta? <Link href="/login">Entrar</Link></> : <Link href="/login"><ArrowLeft size={14} />Voltar para o login</Link>}</div>
      <p className="auth-privacy"><LockKeyhole size={13} />Seus perfis ficam vinculados à sua conta.</p>
    </div></section>
  </main>;
}
