'use client';
import { useState } from 'react';
import { useAppMutation } from '@/core/query/use-app-query';
import { App, Button, Input } from 'antd';
import Link from 'next/link';
import { ProfileAvatar } from '@/components/profiles/profile-avatar';
import { apiAssetUrl } from '@/shared/image-url';
import { createConfiguration } from '@/services/brand/brand.actions';
import type { Brand } from '@/services/brand/brand.types';
import type { Registration } from '@/services/profiles/profiles.types';
import './brand-configurations.css';
export function BrandFirstAnalysis({ profiles, canCreate, onSave, onManage }: {
  profiles: Registration[]; canCreate: boolean; onSave: (brand: Brand) => void; onManage?: () => void;
}) {
  const { message } = App.useApp();
  const [selected, setSelected] = useState<string[]>([]), [name, setName] = useState('Minha marca');
  const mutation = useAppMutation('brand', createConfiguration), busy = mutation.isPending;
  return <section className="card brand-first-analysis"><h2>Monte sua primeira análise</h2>
    <p>{canCreate ? 'Escolha os perfis que você quer analisar juntos e salve sua configuração.' : 'Escolha uma configuração salva para consultar a análise.'}</p>
    {canCreate && profiles.length > 0 && <><div className="brand-profile-suggestions">{profiles.map(profile => <label className="brand-profile-suggestion" key={profile.username}>
      <input type="checkbox" checked={selected.includes(profile.username)} disabled={busy || !selected.includes(profile.username) && selected.length >= 20}
        onChange={event => setSelected(value => event.target.checked ? [...value, profile.username] : value.filter(username => username !== profile.username))} />
      <div className="avatar"><ProfileAvatar src={profile.snapshot?.imageUrl ? apiAssetUrl(`/profiles/${encodeURIComponent(profile.username)}/avatar`) : null} name={profile.username} /></div>
      <span><strong>{profile.snapshot?.fullName || profile.instagram_username || profile.username}</strong><small>@{profile.instagram_username || profile.username}</small></span>
    </label>)}</div><label className="brand-first-analysis-name">Nome da configuração<Input value={name} maxLength={100} onChange={event => setName(event.target.value)} disabled={busy} placeholder="Dê um nome para esta seleção" /></label></>}
    {!profiles.length && <p>Nenhum perfil disponível para esta análise. <Link href="/">Ver seus perfis</Link></p>}
    <div className="brand-first-analysis-actions">{canCreate && profiles.length > 0 && <Button type="primary" loading={busy} disabled={!name.trim() || !selected.length} onClick={async () => {
      try { onSave(await mutation.mutateAsync({ name, usernames: selected })); message.success('Configuração criada.'); }
      catch (error) { message.error(error instanceof Error ? error.message : 'Não foi possível criar a configuração.'); }
    }}>Montar análise{selected.length > 0 ? ` (${selected.length})` : ''}</Button>}
    {onManage && <Button onClick={onManage}>Configurações salvas</Button>}</div>
  </section>;
}
