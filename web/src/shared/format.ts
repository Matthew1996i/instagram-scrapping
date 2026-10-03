export const number = (value: number | null | undefined) => value === null || value === undefined
  ? '—' : new Intl.NumberFormat('pt-BR').format(value);
export const date = (value: string | null | undefined) => value
  ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(value)) : '—';
