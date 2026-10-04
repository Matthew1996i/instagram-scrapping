'use client';

import Link from 'next/link';
import { useState } from 'react';
import { deleteProfile } from '@/app/actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { Registration } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { hasInitialProfile } from '@/services/profiles/profile-readiness';

const ProfileDeleteAction = ({ username }: { username: string }) => {
  const [confirming, setConfirming] = useState(false);
  return <div className="border-t border-[#303544] px-5 py-2 text-right">
    {confirming ? <form action={deleteProfile} className="relative z-20 flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="username" value={username} />
      <span className="mr-auto text-xs text-[#a4aabb]">Excluir perfil?</span>
      <Button type="button" variant="ghost" onClick={() => setConfirming(false)} className="h-7 rounded-[5px] bg-transparent px-2 text-xs text-[#c8ccda]">Cancelar</Button>
      <Button type="submit" variant="destructive" className="h-7 rounded-[5px] bg-[#5d3038] px-2 text-xs text-[#ffd9dd]">Excluir</Button>
    </form> : <Button type="button" variant="ghost" aria-label={`Excluir @${username}`}
      onClick={() => setConfirming(true)} className="relative z-20 h-7 rounded-[5px] bg-transparent px-2 text-xs text-[#d9a5aa]">Excluir perfil</Button>}
  </div>;
};

export const ProfileCard = ({ profile }: { profile: Registration }) => {
  const [imageFailed, setImageFailed] = useState(false);
  const snapshot = profile.snapshot;
  if (!hasInitialProfile(profile)) return <Card role="article"
    className="flex min-h-[224px] flex-col gap-0 rounded-[5px] border border-[#303544] bg-[#1b1e2b] py-0 shadow-none ring-0">
    <div className="flex items-center gap-3 px-5 pt-5">
      <div className="size-12 shrink-0 animate-pulse rounded-[5px] bg-[#303544]" />
      <div><strong className="block text-sm text-[#f5f6fa]">@{profile.username}</strong>
        <span className="mt-1 block text-xs text-[#a4aabb]" role="status">Aguardando dados iniciais…</span></div>
    </div>
    <div className="mt-7 grid grid-cols-2 gap-3 px-5">
      <div className="h-8 animate-pulse rounded-[5px] bg-[#303544]" />
      <div className="h-8 animate-pulse rounded-[5px] bg-[#303544]" />
    </div>
    <div className="mt-auto px-5 pb-3 text-xs text-[#a4aabb]">O card ficará disponível após a primeira coleta.</div>
    <ProfileDeleteAction username={profile.username} />
  </Card>;
  const visibility = snapshot?.isPrivate === true ? 'Privada'
    : snapshot?.isPrivate === false ? 'Pública' : 'Privacidade pendente';
  const verification = snapshot?.isVerified === true ? 'Verificada'
    : snapshot?.isVerified === false ? 'Não verificada' : 'Verificação pendente';

  return <Card role="article" className="relative grid min-h-[224px] grid-rows-[126px_1fr_auto_auto] gap-0 rounded-[5px] border border-[#303544] bg-[#1b1e2b] py-0 shadow-none ring-0 transition-colors hover:border-[#696284]">
    <Link href={`/profiles/${encodeURIComponent(profile.username)}`}
      aria-label={`Abrir perfil @${profile.username}`}
      className="flex min-w-0 items-start gap-3 px-5 pb-4 pt-5 after:absolute after:inset-0 after:z-10 after:rounded-[5px] after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-[#a892ff]">
      <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-[#393050] text-xl font-bold text-[#dacdff]">
        {snapshot?.imageUrl && !imageFailed
          ? <img className="size-full object-cover" src={`/api/profiles/${encodeURIComponent(profile.username)}/avatar`} alt={`Foto de @${profile.username}`} onError={() => setImageFailed(true)} /> : '@'}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <strong className="truncate text-sm font-semibold text-[#f5f6fa]">@{profile.username}</strong>
        {snapshot?.fullName && <span className="truncate text-xs text-[#a4aabb]">{snapshot.fullName}</span>}
        {snapshot?.category && <span className="truncate text-xs text-[#a4aabb]">{snapshot.category}</span>}
        <span className="mt-2 flex flex-wrap gap-1.5">
          <Badge variant="outline" className="h-5 rounded-[5px] border-[#414658] px-1.5 text-[10px] text-[#c8ccda]">{visibility}</Badge>
          <Badge variant="outline" className={`h-5 rounded-[5px] px-1.5 text-[10px] ${snapshot?.isVerified === true ? 'border-[#a892ff] text-[#c8b9ff]' : 'border-[#414658] text-[#c8ccda]'}`}>
            {snapshot?.isVerified === true ? '✓ ' : ''}{verification}
          </Badge>
        </span>
      </span>
    </Link>
    <div className="grid grid-cols-2 gap-3 px-5 pb-4">
      <div><strong className="block text-lg font-semibold tabular-nums text-[#f5f6fa]">{number(snapshot?.counts?.posts)}</strong><span className="text-xs text-[#a4aabb]">publicações</span></div>
      <div><strong className="block text-lg font-semibold tabular-nums text-[#f5f6fa]">{number(snapshot?.counts?.followers)}</strong><span className="text-xs text-[#a4aabb]">seguidores</span></div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#303544] px-5 py-3 text-[11px] text-[#a4aabb]">
      <span className={profile.enabled ? 'text-[#74cdb7]' : ''}>{profile.enabled ? '● Ativo' : '○ Pausado'}</span>
      <span>Próxima coleta {date(profile.next_run_at)}</span>
    </div>
    <ProfileDeleteAction username={profile.username} />
  </Card>;
};
