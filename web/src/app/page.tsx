import { AddProfileForm } from '@/components/profiles/add-profile-form';
import { ProfileCard } from '@/components/profiles/profile-card';
import { PendingProfilesRefresh } from '@/components/profiles/pending-profiles-refresh';
import { Card } from '@/components/ui/card';
import { listProfiles } from '@/services/profiles/profiles.service';
import { hasInitialProfile } from '@/services/profiles/profile-readiness';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const profiles = await listProfiles();
  return <div className="mx-auto max-w-[1160px] px-5 pb-20 pt-12 md:px-8"><PendingProfilesRefresh pending={profiles.some(profile => !hasInitialProfile(profile))} />
    <header className="mb-9 flex flex-wrap items-end justify-between gap-5 border-b border-[#303544] pb-7">
      <div>
        <div className="mb-3 text-[11px] font-semibold tracking-[.16em] text-[#a892ff]">PAINEL DE PERFIS</div>
        <div className="text-3xl font-semibold tracking-[-.04em] text-[#f5f6fa] md:text-[38px]">Seus perfis</div>
        <p className="mb-0 mt-2 text-sm text-[#a4aabb]">Acompanhe a evolução de cada perfil em um só lugar.</p>
      </div>
      <span className="text-sm tabular-nums text-[#a4aabb]">{profiles.length} cadastrado{profiles.length === 1 ? '' : 's'}</span>
    </header>
    <Card className="mb-9 gap-0 rounded-[5px] border border-[#303544] bg-[#1b1e2b] py-5 shadow-none ring-0">
      <div className="px-5 text-sm font-semibold text-[#f5f6fa]">Adicionar perfil</div>
      <AddProfileForm />
    </Card>
    <section aria-label="Perfis cadastrados">
      <div className="mb-4 text-xs font-semibold uppercase tracking-[.12em] text-[#a4aabb]">Perfis cadastrados</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] items-stretch gap-3">
        {profiles.map(profile => <ProfileCard key={profile.username} profile={profile} />)}
      </div>
      {profiles.length === 0 && <p className="py-8 text-sm text-[#a4aabb]">Adicione um perfil para começar a acompanhar sua evolução.</p>}
    </section>
  </div>;
}
