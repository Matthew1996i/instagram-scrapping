'use client';
import { App } from 'antd';
import { useOperationError } from '@/components/layout/use-operation-error';

import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { useAppMutation } from '@/core/query/use-app-query';
import { register } from '@/app/actions';
import { Button, Input } from 'antd';

export function AddProfileForm({ onAdded, onCancel }: { onAdded?: () => void; onCancel?: () => void } = {}) {
  const { message } = App.useApp();
  const router = useRouter();
  const mutation = useAppMutation('profiles', register, ['profiles', 'brand', 'posts']);
  const pending = mutation.isPending;
  useOperationError(mutation.error?.message);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    try { await mutation.mutateAsync(new FormData(form)); message.success('Perfil adicionado.'); form.reset(); router.refresh(); onAdded?.(); }
    catch { /* The mutation error is displayed by useOperationError. */ }
  };
  return <form onSubmit={submit} autoComplete="off" style={{ paddingTop: 12 }}>
    <p style={{ margin: '0 0 20px', color: 'var(--text-secondary)', fontSize: 13 }}>Adicione uma conta pública para acompanhar suas publicações e métricas.</p>
    <label htmlFor="new-instagram-profile" style={{ display: 'block', marginBottom: 8, fontSize: 12, fontWeight: 500 }}>Usuário do Instagram</label>
    <Input id="new-instagram-profile" name="username" prefix="@" placeholder="usuario" required maxLength={30}
      autoComplete="off" autoCapitalize="none" spellCheck={false} size="large" disabled={pending}/>

    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
      {onCancel && <Button onClick={onCancel} disabled={pending}>Cancelar</Button>}
      <Button htmlType="submit" type="primary" loading={pending} icon={<Plus size={14}/>}>Adicionar perfil</Button>
    </div>
  </form>;
}
