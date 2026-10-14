'use client';
import { DatePicker } from 'antd';
import { useMemo, useRef, useState } from 'react';
import type { Dayjs } from 'dayjs';
import { analysisDateDisabled, analysisDateFormat, analysisPickerDate, analysisTimeDisabled,
  selectedAnalysisDate, validAnalysisRange } from '@/shared/analysis-range';
import { analysisPresets } from '@/shared/analysis-presets';

type Props = { value: [Dayjs, Dayjs]; onChange?: (value: [Dayjs, Dayjs]) => void;
  disabled?: boolean; labelledBy: string };

export const AnalysisPeriodPicker = ({ value, onChange, disabled, labelledBy }: Props) => {
  const [editing, setEditing] = useState<'start' | 'end'>('start');
  // Ant validates a preset synchronously after onCalendarChange; keep its new
  // endpoints available before React's next render instead of validating stale dates.
  const draft = useRef<[Dayjs | null, Dayjs | null] | null>(null);
  const picked = useMemo<[Dayjs, Dayjs]>(() => [analysisPickerDate(value[0]), analysisPickerDate(value[1])], [value]);
  const anchor = (partial: 'start' | 'end') => (draft.current ?? picked)[partial === 'start' ? 1 : 0] ?? undefined;
  return <DatePicker.RangePicker value={picked}
    className="analysis-period-picker" allowClear={false} format={analysisDateFormat} showTime={{ format: 'HH:mm:ss' }}
    needConfirm order={false} disabled={disabled} aria-labelledby={labelledBy}
    onFocus={(_, info) => { if (info.range) setEditing(info.range); }}
    onOpenChange={() => { draft.current = null; }}
    onCalendarChange={dates => { draft.current = dates; }}
    disabledDate={(current, info) => analysisDateDisabled(current, { from: info.from ?? anchor(editing) })}
    disabledTime={(current, partial, info) => analysisTimeDisabled(current, partial, { from: info.from ?? anchor(partial) })}
    placeholder={['Data e hora inicial', 'Data e hora final']}
    renderExtraFooter={() => 'Até 1 ano · horário de São Paulo'}
    presets={analysisPresets().map(preset => ({ label: <span className="calendarPreset">{preset.label}</span>,
      value: [analysisPickerDate(preset.value[0]), analysisPickerDate(preset.value[1])] as [Dayjs, Dayjs] }))}
    onChange={range => {
      if (range?.[0] && range[1] && validAnalysisRange(range[0], range[1]))
        onChange?.([selectedAnalysisDate(range[0]), selectedAnalysisDate(range[1])]);
    }} />;
};
