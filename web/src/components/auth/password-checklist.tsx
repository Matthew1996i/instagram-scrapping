import { Check, Circle } from 'lucide-react';
import { passwordRules } from '@/services/auth/auth.validation';
export function PasswordChecklist({ password, confirmation }: { password: string; confirmation: string }) {
  const passed = passwordRules.filter(rule => rule.test(password)).length;
  return <div id="auth-password-guidance" className="password-guidance">
    <div className="password-guidance-heading"><span>Critérios de segurança</span><span aria-live="polite">{passed} de {passwordRules.length}</span></div>
    <div className="password-progress" aria-hidden="true">{passwordRules.map((rule, index) => <span key={rule.id} className={index < passed ? 'complete' : ''} />)}</div>
    <ul>{passwordRules.map(rule => <li key={rule.id} className={rule.test(password) ? 'complete' : ''}>
      {rule.test(password) ? <Check size={13} aria-hidden="true" /> : <Circle size={13} aria-hidden="true" />}<span>{rule.label}</span><span className="sr-only">{rule.test(password) ? ': atendido' : ': pendente'}</span>
    </li>)}</ul>
    {confirmation && <p className={password === confirmation ? 'complete' : ''} aria-live="polite">{password === confirmation ? 'As senhas coincidem.' : 'As senhas ainda não coincidem.'}</p>}
  </div>;
}
