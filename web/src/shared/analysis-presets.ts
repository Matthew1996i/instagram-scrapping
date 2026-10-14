import dayjs from './dayjs';
import { analysisTimezone } from './analysis-range';

export const analysisPresets = (today = dayjs().tz(analysisTimezone)) => {
  const end = today.endOf('day');
  const days = [7, 30].map(count => ({ label: `${count} dias`,
    value: [end.startOf('day').subtract(count - 1, 'day'), end] as [dayjs.Dayjs, dayjs.Dayjs] }));
  const months = [1, 2, 3, 6, 12].map(count => {
    let start = end.startOf('day').subtract(count, 'month').add(1, 'day');
    while (end.isAfter(start.add(count, 'month'))) start = start.add(1, 'day');
    return { label: count === 12 ? '1 ano' : `${count} ${count === 1 ? 'mês' : 'meses'}`,
      value: [start, end] as [dayjs.Dayjs, dayjs.Dayjs] };
  });
  return [...days, ...months];
};
