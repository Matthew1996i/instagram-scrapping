import dayjs from './dayjs';
import type { Dayjs } from 'dayjs';
import { analysisTimezone, validAnalysisRange } from './analysis-range';

export const readAnalysisSearch = (params: URLSearchParams, fallback: [Dayjs, Dayjs]) => {
  const from = params.get('from'), to = params.get('to');
  const explicitZone = /(?:Z|[+-]\d{2}:\d{2})$/i;
  const parsed = from && to && explicitZone.test(from) && explicitZone.test(to) ? [dayjs(from), dayjs(to)] : null;
  const range: [Dayjs, Dayjs] = parsed?.every(date => date.isValid())
    ? [parsed[0].tz(analysisTimezone), parsed[1].tz(analysisTimezone)] : fallback;
  const unit = params.get('unit') ?? '';
  return { range: validAnalysisRange(...range) ? range : fallback,
    unit: /^[A-Za-z0-9._]{1,30}$/.test(unit) ? unit : '' };
};

export const writeAnalysisSearch = (params: URLSearchParams, range: [Dayjs, Dayjs], unit: string) => {
  const next = new URLSearchParams(params);
  next.set('from', range[0].toISOString()); next.set('to', range[1].toISOString());
  if (unit) next.set('unit', unit); else next.delete('unit');
  return next;
};
