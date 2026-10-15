'use client';
import { useState } from 'react';
import { useAppMutation } from '@/core/query/use-app-query';
import { App, Button, Input, Select } from 'antd';
import { AppDrawer } from '@/components/drawer/app-drawer';
import type { Registration } from '@/services/profiles/profiles.types';
import type { Brand, BrandConfiguration as SavedConfiguration } from '@/services/brand/brand.types';
import { createConfiguration, updateConfiguration } from '@/services/brand/brand.actions';

export function BrandConfiguration({ configuration, profiles, onSave, onClose }: {
  configuration: SavedConfiguration | null; profiles: Registration[]; onSave: (brand: Brand) => void; onClose: () => void;
}) {
  const { message } = App.useApp();
  const [name, setName] = useState(configuration?.name || ''), [usernames, setUsernames] = useState<string[]>(configuration?.usernames || []);
  const mutation = useAppMutation('brand', (value: Pick<Brand, 'name' | 'usernames'>) => configuration ? updateConfiguration(configuration._id, value) : createConfiguration(value));
  const saving = mutation.isPending;
  const save = async () => {
    try {
      const value = { name: name.trim(), usernames };
      onSave(await mutation.mutateAsync(value));
      message.success(configuration ? 'Perfil de análise atualizado.' : 'Perfil de análise criado.');
    } catch (error) { message.error(error instanceof Error ? error.message : 'Não foi possível salvar o perfil de análise.'); }
  };
  return <AppDrawer open size={480} title={configuration ? 'Editar perfil de análise' : 'Novo perfil de análise'} onClose={onClose}
    footer={<><Button onClick={onClose} disabled={saving}>Cancelar</Button><Button type="primary" loading={saving} disabled={!name.trim() || !usernames.length || usernames.length > 20} onClick={() => void save()}>Salvar perfil</Button></>}>
    <div className="workspace-editor"><p className="workspace-field-help">Agrupe os perfis que você quer acompanhar em uma mesma análise.</p>
      <label htmlFor="brand-name">Nome<Input id="brand-name" value={name} onChange={event => setName(event.target.value)} maxLength={100} disabled={saving} placeholder="Ex.: IPR — todas as clínicas" /></label>
      <label htmlFor="brand-members">Perfis de Instagram<Select id="brand-members" mode="multiple" value={usernames} onChange={setUsernames} disabled={saving} placeholder="Escolha os perfis"
        options={profiles.map(profile => ({ value: profile.username, label: `@${profile.instagram_username || profile.username}` }))} /></label>
      <small>Até 20 perfis por análise. Os perfis cadastrados e seus dados são preservados ao excluir este agrupamento.</small>
    </div>
  </AppDrawer>;
}
