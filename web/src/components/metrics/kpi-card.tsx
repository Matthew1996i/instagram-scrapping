import type { ReactNode } from 'react';

export const KpiCard = ({ label, value, context, icon, tone = 'neutral' }: {
  label: string; value: ReactNode; context?: ReactNode; icon?: ReactNode;
  tone?: 'neutral' | 'positive' | 'negative';
}) => {
  return <div className={`card kpi-card kpi-${tone}`}>
    <div className="kpi-label">{icon && <span aria-hidden="true">{icon}</span>}{label}</div>
    <strong className="kpi-value">{value}</strong>
    {context && <div className="kpi-context">{context}</div>}
  </div>;
};
