import dayjs from './dayjs';
import type { Dayjs } from 'dayjs';

export const analysisTimezone = 'America/Sao_Paulo';
export const analysisDateFormat = 'DD/MM/YYYY HH:mm:ss';
const wallTime = (value: Dayjs) => dayjs.utc(value.format('YYYY-MM-DD HH:mm:ss.SSS'));
export const selectedAnalysisDate = (value: Dayjs) =>
  dayjs.tz(value.format('YYYY-MM-DD HH:mm:ss.SSS'), analysisTimezone);
// Picker values use wall-clock fields, never the browser's conversion of a UTC instant.
export const analysisPickerDate = (value: Dayjs) => dayjs(value.format('YYYY-MM-DD HH:mm:ss.SSS'));

export const analysisDateDisabled = (current: Dayjs, info: { from?: Dayjs },
  today = dayjs().tz(analysisTimezone)) => {
  const candidate = wallTime(current).startOf('day');
  if (candidate.isAfter(wallTime(today).startOf('day'))) return true;
  if (!info.from) return false;
  const anchor = wallTime(info.from).startOf('day');
  const [first, last] = candidate.isBefore(anchor) ? [candidate, anchor] : [anchor, candidate];
  return last.isAfter(first.add(1, 'year'));
};

export const validAnalysisRange = (start: Dayjs, end: Dayjs) => {
  if (!start.isValid() || !end.isValid()) return false;
  const first = wallTime(start), last = wallTime(end);
  return !last.isBefore(first) && !last.isAfter(first.add(1, 'year')) &&
    !analysisDateDisabled(end, { from: start });
};

export const analysisTimeDisabled = (current: Dayjs, partial: 'start' | 'end', info: { from?: Dayjs }) => {
  if (!info.from) return {};
  const anchor = wallTime(info.from);
  let minimum = partial === 'end' ? anchor : anchor.subtract(1, 'year');
  // A leap-day end has no anniversary in the preceding non-leap year.
  if (partial === 'start' && minimum.add(1, 'year').isBefore(anchor)) minimum = minimum.add(1, 'day').startOf('day');
  const maximum = partial === 'end' ? anchor.add(1, 'year') : anchor;
  const day = wallTime(current).startOf('day');
  const outside = (start: Dayjs, end: Dayjs) => end.isBefore(minimum) || start.isAfter(maximum);
  const values = (count: number) => Array.from({ length: count }, (_, index) => index);
  return {
    disabledHours: () => values(24).filter(hour => outside(day.hour(hour), day.hour(hour).endOf('hour'))),
    disabledMinutes: (hour: number) => values(60).filter(minute => {
      const start = day.hour(hour).minute(minute);
      return outside(start, start.endOf('minute'));
    }),
    disabledSeconds: (hour: number, minute: number) => values(60).filter(second => {
      const start = day.hour(hour).minute(minute).second(second);
      return outside(start, start.endOf('second'));
    }),
  };
};

export const previousAnalysisRange = (start: Dayjs, end: Dayjs): [Dayjs, Dayjs] =>
  [start.subtract(end.valueOf() - start.valueOf() + 1, 'millisecond'), start.subtract(1, 'millisecond')];
