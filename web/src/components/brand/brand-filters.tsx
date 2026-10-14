'use client';
import { Button, Select } from 'antd';
import { SlidersHorizontal } from 'lucide-react';
import type { Dayjs } from 'dayjs';
import { AnalysisPeriodPicker } from '@/components/filters/analysis-period-picker';

type Props = { range: [Dayjs, Dayjs]; unit: string; usernames: string[]; handles?: Record<string, string>; disabled?: boolean;
  onRange?: (range: [Dayjs, Dayjs]) => void; onUnit?: (unit: string) => void; onManage?: () => void };
export const BrandFilters = ({ range, unit, usernames, handles = {}, disabled, onRange, onUnit, onManage }: Props) => {
  return <div className="card brand-filters"><div className="periodControls">
    <span className="filter-period-label" id="brand-period-label">Período de análise</span>
    <AnalysisPeriodPicker value={range} onChange={onRange} disabled={disabled} labelledBy="brand-period-label" />
    </div><div className="brand-unit-filter"><label htmlFor="brand-unit">Unidade</label>
      <Select id="brand-unit" value={unit} onChange={onUnit} disabled={disabled}
        options={[{ value: '', label: 'Todas as unidades' }, ...usernames.map(username => ({ value: username, label: `@${handles[username] || username}` }))]} />
    </div><Button className="brand-manage-profiles" icon={<SlidersHorizontal size={15} />} onClick={onManage}
      disabled={disabled || !onManage}>Gerenciar perfis</Button></div>;
};
