import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { Tooltip } from 'antd';
import { number } from '@/shared/format';
import './comment-change-indicator.css';

export const CommentChangeIndicator = ({ current, previous }: { current: number; previous?: number }) => {
  if (previous === undefined) return <Tooltip title="Sem dados do período anterior para comparar."><span className="comment-change-neutral">—</span></Tooltip>;
  const difference = current - previous, Icon = difference > 0 ? TrendingUp : difference < 0 ? TrendingDown : Minus;
  const percent = previous > 0 ? Math.abs(difference / previous * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : difference === 0 ? '0%' : '—';
  return <Tooltip title={`Comparação com o período anterior de mesma duração: ${number(previous)} comentários. Percentual indisponível quando a base é zero.`}>
    <span className={`comment-change comment-change-${difference > 0 ? 'gain' : difference < 0 ? 'loss' : 'neutral'}`}>
      <Icon size={14} /><b>{difference > 0 ? '+' : difference < 0 ? '−' : ''}{number(Math.abs(difference))}</b><span>{percent}</span>
    </span>
  </Tooltip>;
};
