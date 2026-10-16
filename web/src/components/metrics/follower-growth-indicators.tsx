'use client';
import { Skeleton } from 'antd';
import { DemographicInfo } from '@/components/demographics/demographic-info';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { followerGrowthRate } from '@/shared/follower-growth-rate';
import { number } from '@/shared/format';
export function FollowerGrowthIndicators({ followers, net, periodEnd, loading = false }: { loading?: boolean; followers: number | null; net: number | null; periodEnd: number }) {
  const rate = followerGrowthRate(followers, net, periodEnd);
  const Icon = net == null || net === 0 ? Minus : net > 0 ? TrendingUp : TrendingDown;
  const tone = net == null || net === 0 ? 'neutral' : net > 0 ? 'positive' : 'negative';
  return <div className="follower-growth-indicators">
    <div><span>Saldo de seguidores</span><strong className={`growth-tone-${tone}`}><Icon size={18} aria-hidden="true" />{loading ? <Skeleton.Input active size="small" style={{ width: 45, height: 20 }} /> : net === null ? '—' : `${net > 0 ? '+' : ''}${number(net)}`}</strong></div>
    <div><span>Taxa de crescimento <DemographicInfo label="Como a taxa de crescimento é estimada">{rate === null ? 'A taxa exige um período que termine hoje e saldo inicial maior que zero. O Instagram não fornece o total histórico para períodos encerrados.' : 'Estimativa: saldo de ganhos e perdas ÷ (seguidores atuais − saldo) × 100. Calculada com os dados da Meta, sujeitos a atraso.'}</DemographicInfo></span>
      <strong className={rate === null ? '' : `growth-tone-${tone}`}><Icon size={18} aria-hidden="true" />{loading ? <Skeleton.Input active size="small" style={{ width: 60, height: 20 }} /> : rate === null ? '—' : `${rate > 0 ? '+' : ''}${rate.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`}</strong></div>
  </div>;
}
