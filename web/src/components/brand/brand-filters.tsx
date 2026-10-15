'use client';
import { Select } from 'antd';
import type { Dayjs } from 'dayjs';
import { AnalysisPeriodPicker } from '@/components/filters/analysis-period-picker';
import type { BrandConfiguration } from '@/services/brand/brand.types';

type Props = { range: [Dayjs, Dayjs]; disabled?: boolean; configurations: BrandConfiguration[]; selectedId?: string; selecting?: boolean;
  onRange?: (range: [Dayjs, Dayjs]) => void; onSelect?: (id: string) => void };
export const BrandFilters = ({ range, disabled, onRange, configurations, selectedId, onSelect, selecting }: Props) => {
  return <div className="card brand-filters"><div className="periodControls brand-filter-field">
    <label className="brand-filter-label" id="brand-period-label">Período de análise</label>
    <AnalysisPeriodPicker value={range} onChange={onRange} disabled={disabled} labelledBy="brand-period-label" />
    </div><div className="brand-analysis-filter brand-filter-field"><label className="brand-filter-label" htmlFor="brand-analysis-profile">Perfil de análise</label>
      <Select id="brand-analysis-profile" value={selectedId} placeholder="Escolha um perfil" disabled={disabled || selecting} loading={selecting}
        onChange={onSelect} options={configurations.map(configuration => ({ value: configuration._id, label: configuration.name, disabled: !onSelect }))}
        notFoundContent="Nenhum perfil de análise cadastrado" />
    </div></div>;
};
