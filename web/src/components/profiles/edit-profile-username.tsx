'use client';
import { App } from 'antd';
import { usePermission } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAppMutation } from '@/core/query/use-app-query';
import { Input, Popconfirm, ConfigProvider } from 'antd';
import { Pencil } from 'lucide-react';
import { editProfileUsername } from '@/services/profiles/profiles.actions';
export const EditProfileUsername = ({ username, handle }: { username: string; handle: string }) => {
  const { message } = App.useApp();
  const allowed = usePermission('profiles:update', username);
  const router = useRouter();
  const [current, setCurrent] = useState(handle), [draft, setDraft] = useState(handle);
  const [open, setOpen] = useState(false), [error, setError] = useState('');
  const mutation = useAppMutation('profiles', (value: string) => editProfileUsername(username, value), ['profiles', 'brand', 'posts']);
  const saving = mutation.isPending;
  useOperationError(error || mutation.error?.message);
  const save = async () => {
    const value = draft.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(value)) { setError('Informe um usuário válido do Instagram.'); return; }
    setError('');
    try { const result = await mutation.mutateAsync(value);
      if (!result.ok) { setError(result.error); return; }
      setCurrent(result.instagram_username); message.success("Usuário atualizado."); setOpen(false); router.refresh(); }
    catch { setError('Não foi possível salvar o usuário.'); }
  };
  if (!allowed) return <small>@{current}</small>;
  return <ConfigProvider theme={{ token: { borderRadius: 8 } }}>
    <div className="profile-username-editor"><small>@{current}</small>
      <Popconfirm open={open} placement="bottomLeft" icon={null} title="Corrigir usuário do Instagram"
        description={<div style={{ width: 280 }}>
          <p style={{ margin: '8px 0 12px' }}>Informe o novo @ da mesma conta. O histórico será mantido.</p>
          <Input aria-label="Novo usuário do Instagram" prefix="@" value={draft} maxLength={31}
            onChange={event => setDraft(event.target.value)} onPressEnter={() => !saving && void save()} disabled={saving}/>
           
        </div>}
        okText="Salvar" cancelText="Cancelar" onConfirm={save} onCancel={() => !saving && setOpen(false)}
        okButtonProps={{ loading: saving }} cancelButtonProps={{ disabled: saving }}
        onOpenChange={next => { if (!saving) { setOpen(next); if (next) { setDraft(current); setError(''); } } }}>
        <button type="button" aria-label="Editar usuário"><Pencil size={13}/></button>
      </Popconfirm>
    </div>
  </ConfigProvider>;
};
