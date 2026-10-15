'use client';
import { Button, Input } from 'antd';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { AccountAvatarPicker } from './account-avatar-picker';
import { Pencil } from 'lucide-react';
import { useAccountProfile } from './use-account-profile';

export const AccountProfileDrawer = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const state = useAccountProfile(open), { user, workspace, values, errors, busy } = state;
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const fields = [['firstName', 'Nome', 'given-name'], ['lastName', 'Sobrenome', 'family-name'], ['phone', 'Telefone (opcional)', 'tel']] as const;
  const passwords = [['currentPassword', 'Senha atual', 'current-password'], ['password', 'Nova senha', 'new-password'], ['confirmPassword', 'Confirme a nova senha', 'new-password']] as const;
  return <AppDrawer rootClassName="account-profile-drawer" title={<div className="account-profile-title"><span>Meu perfil</span><p>Gerencie seus dados e sua senha de acesso.</p></div>} styles={{ body: { padding: '0 24px 24px' } }} open={open} onClose={onClose} size={400}
    footer={state.dirty ? <Button type="primary" loading={busy} onClick={() => void state.save()}>Salvar alterações</Button> : undefined}>
    <section className="account-profile-identity" aria-label="Minha conta">
      <AccountAvatarPicker value={values.avatarUrl || user?.avatarUrl || ''} initials={initials} disabled={busy} onChange={value => state.change('avatarUrl', value)} /><div><h2>{user?.name || 'Minha conta'}</h2><p>{workspace?.name}</p></div>
    </section>
    <section className="account-profile-section" aria-labelledby="account-information-title">
      <div className="account-profile-section-heading"><h3 id="account-information-title">Informações da conta</h3>
        <Button size="small" icon={<Pencil size={12} />} disabled={busy} onClick={state.toggleEditing}>{state.editing ? 'Cancelar edição' : 'Editar'}</Button></div>
      <div className="account-profile-fields">{fields.map(([key, label, autoComplete]) => <div className={`account-profile-field account-profile-field-${key}`} key={key}>
        <label htmlFor={`account-${key}`}>{label}</label><Input id={`account-${key}`} type={key === 'phone' ? 'tel' : 'text'} value={values[key]} autoComplete={autoComplete}
          disabled={!state.editing || busy} maxLength={key === 'phone' ? 40 : 100} onChange={event => state.change(key, event.target.value)} status={errors[key] ? 'error' : undefined} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `account-${key}-error` : undefined} />
        {errors[key] && <p className="account-profile-error" id={`account-${key}-error`}>{errors[key]}</p>}
      </div>)}<div className="account-profile-field account-profile-field-email"><label htmlFor="account-email">E-mail</label><Input id="account-email" value={user?.email || ''} disabled /></div></div>
    </section>
    <section className="account-profile-section" aria-labelledby="account-password-title">
      <div className="account-profile-section-heading"><h3 id="account-password-title">Senha de acesso</h3><Button size="small" disabled={busy} onClick={state.togglePasswordEditing}>{state.passwordEditing ? 'Cancelar' : 'Alterar senha'}</Button></div>
      {state.passwordEditing && <div className="account-profile-fields">{passwords.map(([key, label, autoComplete]) => <div className={`account-profile-field account-profile-field-${key}`} key={key}>
        <label htmlFor={`account-${key}`}>{label}</label><Input.Password id={`account-${key}`} value={values[key]} autoComplete={autoComplete} disabled={busy}
          onChange={event => state.change(key, event.target.value)} status={errors[key] ? 'error' : undefined} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `account-${key}-error` : undefined} />
        {errors[key] && <p className="account-profile-error" id={`account-${key}-error`}>{errors[key]}</p>}
      </div>)}</div>}
    </section>
  </AppDrawer>;
};
