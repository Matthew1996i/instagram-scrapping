'use client';
import { App } from 'antd';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useState } from 'react';
import { Alert, Button, Input, Modal, Select } from 'antd';
import type { Registration } from '@/services/profiles/profiles.types';
import type { Brand } from '@/services/brand/brand.types';
import { configureBrand } from '@/services/brand/brand.actions';
export function BrandConfiguration({ brand, profiles, onSave, onClose }: {
  brand: Brand | null; profiles: Registration[]; onSave: (brand: Brand) => void; onClose: () => void;
}) {
  const { message } = App.useApp();
  const [name, setName] = useState(brand?.name ?? '');
  const [usernames, setUsernames] = useState<string[]>(brand?.usernames ?? []);
  const [saving, setSaving] = useState(false), [error, setError] = useState(false);
  useOperationError(error, 'Não foi possível salvar a marca.');
  const save = async () => {
    setSaving(true); setError(false);
    try { onSave(await configureBrand({ name, usernames })); message.success("Marca salva."); } catch { setError(true); }
    finally { setSaving(false); }
  };
  return <Modal open title="Perfis da minha marca" onCancel={onClose} footer={null} width={520}>
    <form className="brand-configuration" onSubmit={event => { event.preventDefault(); void save(); }}>
      <p>Selecione os perfis que representam sua marca. As unidades serão consolidadas sem repetir comentários ou pessoas.</p>
      <label htmlFor="brand-name">Nome da marca</label><Input id="brand-name" value={name} onChange={event => setName(event.target.value)} maxLength={100} placeholder="Nome da clínica" />
      <label htmlFor="brand-members">Perfis e unidades</label><Select id="brand-members" mode="multiple" value={usernames} onChange={setUsernames}
        placeholder="Selecione os perfis" options={profiles.map(profile => ({ value: profile.username, label: `@${profile.instagram_username || profile.username}` }))} />
      
      <Button type="primary" htmlType="submit" loading={saving} disabled={!name.trim() || !usernames.length || usernames.length > 20}>Salvar marca</Button>
    </form>
  </Modal>;
}
