'use client';
import { Alert, Spin } from 'antd';
import { CheckCircle2 } from 'lucide-react';
import { ProfileAvatar } from './profile-avatar';
import type { ProfilePreview as Preview } from '@/services/connections/connections.types';
import { number } from '@/shared/format';
import './profile-preview.css';

export const ProfilePreview = ({ preview, loading, error, invalid }: { preview?: Preview; loading: boolean; error?: string; invalid: boolean }) =>
  <div className="profile-lookup-status" aria-live="polite" aria-atomic="true">
    {loading ? <div className="profile-lookup-loading"><Spin size="small" /><span>Consultando perfil na Meta...</span></div>
      : preview ? <div className="profile-lookup-card"><ProfileAvatar src={preview.imageUrl} name={preview.username} />
        <div><strong>{preview.name}</strong><span>@{preview.username}</span><small>{number(preview.followers)} seguidores · {number(preview.posts)} publicações</small>
          {preview.biography && <p>{preview.biography}</p>}</div><CheckCircle2 size={18} aria-label="Perfil confirmado pela API" /></div>
      : error ? <Alert type="warning" showIcon title="Não foi possível confirmar o perfil pela API" description={error} />
      : invalid ? <p className="profile-lookup-hint">Use apenas letras, números, pontos e sublinhados, sem espaços.</p>
      : <p className="profile-lookup-hint">Digite o usuário para conferir a foto e o nome antes de adicionar.</p>}
  </div>;
