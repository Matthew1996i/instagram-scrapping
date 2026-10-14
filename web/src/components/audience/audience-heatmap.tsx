'use client';

import { useState } from 'react';
import { Tooltip } from 'antd';
import type { ProfileAudience } from '@/services/profiles/profiles.types';
import { number } from '@/shared/format';
import { AudienceCommentsModal } from './audience-comments-modal';

export const weekdayNames = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const hours = Array.from({ length: 24 }, (_, hour) => hour);

export const AudienceHeatmap = ({ data, username, refreshKey }: { data: ProfileAudience; username: string; refreshKey: number }) => {
  const [selected, setSelected] = useState<{ day: number; hour: number } | null>(null);
  const [opened, setOpened] = useState(false);
  const cells = new Map(data.heatmap.map(cell => [`${cell.day}:${cell.hour}`, cell.count]));
  const maximum = Math.max(0, ...data.heatmap.map(cell => cell.count));
  const peak = [...data.heatmap].sort((a, b) => b.count - a.count || a.day - b.day || a.hour - b.hour)[0];
  const active = selected || peak;
  const count = active ? cells.get(`${active.day}:${active.hour}`) || 0 : 0;
  return <section className="card audience-heatmap" aria-labelledby="heatmap-title">
    <div className="sectionHead"><div><h2 id="heatmap-title">Quando seu público comenta</h2>
      <p className="section-description">Dias da semana × hora do dia · comentários no período · horário de São Paulo</p></div>
      <span className="audience-sample">{number(data.totals.comments)} registros</span></div>
    <div className="heatmap-scroll"><div className="heatmap-grid" role="group" aria-label="Mapa de calor de comentários por dia e hora">
      <span className="heatmap-axis">Dia / hora</span>{hours.map(hour => <span key={hour} className="heatmap-hour" aria-hidden="true">{hour % 3 === 0 ? `${String(hour).padStart(2, '0')}h` : ''}</span>)}
      {weekdayNames.map((day, index) => <div className="heatmap-row" key={day}><span className="heatmap-day">{day}</span>
        {hours.map(hour => {
          const value = cells.get(`${index + 1}:${hour}`) || 0;
          const intensity = value ? Math.min(4, Math.ceil(value / Math.max(1, maximum) * 4)) : 0;
          const label = `${day}, ${String(hour).padStart(2, '0')}h–${String(hour).padStart(2, '0')}h59: ${number(value)} comentários`;
          return <Tooltip key={hour} title={label}><button type="button" className="heatmap-cell"
            disabled={value === 0}
            aria-label={label} aria-pressed={selected?.day === index + 1 && selected.hour === hour}
            style={{ background: `var(--heatmap-level-${intensity})` }}
            onClick={() => { setSelected({ day: index + 1, hour }); setOpened(true); }} /></Tooltip>;
        })}</div>)}
    </div></div>
    <div className="heatmap-footer"><span>Menor atividade{[0, 1, 2, 3, 4].map(level => <i key={level} aria-hidden="true" style={{ background: `var(--heatmap-level-${level})` }} />)}Maior atividade</span>
      {active && <strong>{selected ? 'Faixa selecionada' : 'Pico observado'}: {weekdayNames[active.day - 1]}, {active.hour}h · {number(count)} comentários</strong>}</div>
    <p className="audience-note">Use os picos para planejar atendimento e testar horários de conteúdo. A amostra mostra comentários registrados, não todos os seguidores online.</p>
    {!data.totals.comments && <p className="empty">Nenhum comentário com data disponível nesse período.</p>}
    {opened && selected && <AudienceCommentsModal key={`${selected.day}:${selected.hour}`} username={username} from={data.from} to={data.to} cell={selected}
      weekday={weekdayNames[selected.day - 1]} refreshKey={refreshKey} source={data.cacheScope} periodData={data} onClose={() => setOpened(false)} />}
  </section>;
};
