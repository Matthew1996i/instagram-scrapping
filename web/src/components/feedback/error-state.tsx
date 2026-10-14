'use client';
import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import './error-state.css';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { brand } from '@/core/brand';
type Props = { kind?: 'error' | 'not-found'; title?: string; caption?: string; fullPage?: boolean; onRetry?: () => void };
export function ErrorState({ kind = 'error', title, caption, fullPage = false, onRetry }: Props) {
  const missing = kind === 'not-found';
  return <section className={`error-state${fullPage ? ' error-state-page' : ''}`} aria-labelledby={`error-title-${kind}`}>
    {fullPage && <a className="error-state-brand" href="/" aria-label={`${brand.name}: início`}><BrandWordmark compact /></a>}
    <div className="error-state-content"><img src={`/illustrations/${missing ? 'not-found' : 'unavailable'}.svg`} width={280} height={180} alt="" />
      <span className="error-state-eyebrow">{missing ? 'Página não encontrada · 404' : 'Uma pausa inesperada'}</span>
      <h1 id={`error-title-${kind}`}>{title || (missing ? 'Não encontramos esta página' : 'Não conseguimos carregar esta página')}</h1>
      <p>{caption || (missing ? 'O endereço pode ter mudado ou esta página não está mais disponível. Volte ao início para continuar.' : 'Não foi possível conectar aos dados agora. Tente novamente em instantes para continuar de onde parou.')}</p>
      <div className="error-state-actions">{onRetry ? <button className="error-state-primary" type="button" onClick={onRetry}><RotateCw size={15} />Tentar novamente</button> : <a className="error-state-primary" href="/">Ir para o início<ArrowRight size={15} /></a>}
        {onRetry ? <a className="error-state-secondary" href="/">Voltar ao início</a> : <button className="error-state-secondary" type="button" onClick={() => { if (window.history.length > 1) window.history.back(); else window.location.assign('/'); }}><ArrowLeft size={15} />Voltar</button>}
      </div>
    </div>
  </section>;
}
