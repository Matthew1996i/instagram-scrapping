'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import type { Registration } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { apiAssetUrl } from '@/shared/image-url';
import { hasInitialProfile } from '@/services/profiles/profile-readiness';
import { DeleteProfileButton } from './delete-profile-button';
import { ProfileAvatar } from './profile-avatar';
import { VerifiedBadge } from './verified-badge';

export const ProfileCard = ({ profile }: { profile: Registration }) => {
  const snapshot = profile.snapshot;
  if (!hasInitialProfile(profile)) return <Card role="article"
    className="flex min-h-[224px] flex-col gap-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-0 shadow-none ring-0">
    <div className="flex items-center gap-3 px-5 pt-5">
      <div className="size-10 shrink-0 animate-pulse rounded-full bg-[var(--border)]" />
      <div><strong className="block text-sm text-[var(--text-primary)]">@{profile.instagram_username || profile.username}</strong>
        <span className="mt-1 block text-xs text-[var(--text-secondary)]" role="status">Aguardando dados iniciais…</span></div>
    </div>
    <div className="mt-7 grid grid-cols-2 gap-3 px-5">
      <div className="h-8 animate-pulse rounded-lg bg-[var(--border)]" />
      <div className="h-8 animate-pulse rounded-lg bg-[var(--border)]" />
    </div>
    <div className="mt-auto px-5 pb-3 text-xs text-[var(--text-secondary)]">O card ficará disponível após a primeira coleta.</div>
    <div className="border-t border-[var(--border)]">
      <DeleteProfileButton username={profile.username} />
    </div>
  </Card>;
  const visibility = snapshot?.isPrivate === true ? 'Privada'
    : snapshot?.isPrivate === false ? 'Pública' : 'Privacidade pendente';
  const verification = snapshot?.isVerified === true ? 'Verificada'
    : snapshot?.isVerified === false ? 'Não verificada' : 'Verificação pendente';

  return <Card role="article" className="relative grid min-h-[224px] grid-rows-[126px_1fr_auto] gap-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-0 shadow-none ring-0 transition-colors hover:border-[var(--border-strong)]">
    <Link href={`/profiles/${encodeURIComponent(profile.username)}`}
      aria-label={`Abrir perfil @${profile.username}`}
      className="flex min-w-0 items-start gap-3 px-5 pb-4 pt-5 after:absolute after:inset-0 after:z-10 after:rounded-lg after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-[var(--accent)]">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--accent-soft)] text-xl font-semibold text-[var(--accent)]">
        <ProfileAvatar src={snapshot?.imageUrl ? apiAssetUrl(`/profiles/${encodeURIComponent(profile.username)}/avatar`) : null} name={profile.username} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1"><strong className="truncate text-sm font-semibold text-[var(--text-primary)]">@{profile.instagram_username || profile.username}</strong>{snapshot?.isVerified === true && <VerifiedBadge />}</span>
        {snapshot?.fullName && <span className="truncate text-xs text-[var(--text-secondary)]">{snapshot.fullName}</span>}
        {snapshot?.category && <span className="truncate text-xs text-[var(--text-secondary)]">{snapshot.category}</span>}
        <span className="mt-2 flex flex-wrap gap-1.5">
          <Badge variant="outline" className="h-5 rounded-lg border-[var(--border-strong)] px-1.5 text-[10px] text-[var(--text-secondary)]">{visibility}</Badge>
          {snapshot?.isVerified !== true && <Badge variant="outline" className="h-5 rounded-lg border-[var(--border-strong)] px-1.5 text-[10px] text-[var(--text-secondary)]">{verification}</Badge>}
        </span>
      </span>
    </Link>
    <div className="grid grid-cols-2 gap-3 px-5 pb-4">
      <div><strong className="block text-lg font-semibold tabular-nums text-[var(--text-primary)]">{number(snapshot?.counts?.posts)}</strong><span className="text-xs text-[var(--text-secondary)]">publicações</span></div>
      <div><strong className="block text-lg font-semibold tabular-nums text-[var(--text-primary)]">{number(snapshot?.counts?.followers)}</strong><span className="text-xs text-[var(--text-secondary)]">seguidores</span></div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-5 py-3 text-[11px] text-[var(--text-secondary)]">
      <span className={profile.enabled ? 'text-[var(--positive)]' : ''}>{profile.enabled ? '● Ativo' : '○ Pausado'}</span>
      <span>Próxima coleta {date(profile.next_run_at)}</span>
    </div>
    <div className="border-t border-[var(--border)]">
      <DeleteProfileButton username={profile.username} />
    </div>
  </Card>;
};
