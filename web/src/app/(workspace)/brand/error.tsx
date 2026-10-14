'use client';
import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { ErrorState } from '@/components/feedback/error-state';
export default function BrandError({ reset }: { reset: () => void }) {
  return <AppShell heading={<div className="home-topbar-heading"><h1>Minha marca</h1><p>Percepção, interesse e problemas que precisam da sua atenção.</p></div>}>
    <div className="shell brandShell"><ErrorState title="Não conseguimos carregar sua marca" caption="Os dados estão temporariamente indisponíveis. Tente novamente em instantes." onRetry={reset} /></div>
  </AppShell>;
}
