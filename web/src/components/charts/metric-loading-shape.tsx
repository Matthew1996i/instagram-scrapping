import geography from '@/shared/geography/brazil-states.json';
import { ChartSkeleton } from '@/components/metrics/chart-skeleton';
import './metric-loading-shape.css';
export function MetricLoadingShape({ variant = 'line' }: { variant?: 'line' | 'area' | 'bars' | 'horizontal' | 'map' | 'table' | 'pie' }) {
  return <div className={`metric-loading-shape metric-loading-${variant}`} role="status" aria-label="Carregando dados" aria-busy="true">
    {variant === 'pie' ? <svg viewBox="0 0 240 240" aria-hidden="true"><circle cx="120" cy="110" r="85" /><path d="M120 110L120 25A85 85 0 0 1 193.6 152.5Z" fill="var(--border)" /><rect x="45" y="215" width="40" height="6" rx="3" /><rect x="100" y="215" width="40" height="6" rx="3" /><rect x="155" y="215" width="40" height="6" rx="3" /></svg> : variant === 'map' ? <svg viewBox="0 0 500 500" aria-hidden="true">{geography.states.map(state => <path key={state.code} d={state.path} />)}</svg> :
      variant === 'table' ? <div className="metric-loading-table"><div className="metric-loading-row metric-loading-table-head"><i /><i /><i /></div>{[0, 1, 2, 3, 4, 5].map(row => <div className="metric-loading-row" key={row}><i style={{ width: `${75 - row * 6}%` }} /><i /><i /></div>)}</div> :
      variant === 'horizontal' ? <svg viewBox="0 0 800 240" preserveAspectRatio="none" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((row) => <g key={row}><rect x="5" y={row * 36 + 12} width="65" height="7" rx="3" /><rect x="90" y={row * 36 + 5} width={620 - row * 75} height="22" rx="3" /></g>)}</svg> :
      <ChartSkeleton lineOnly={variant === 'line'} bars={variant === 'bars'} />}
  </div>;
}
