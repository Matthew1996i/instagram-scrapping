'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { ArrowLeft } from 'lucide-react';
import geography from '@/shared/geography/brazil-states.json';
import { stateIds } from '@/services/geography/geography.types';
import { cityMapCounts, loadMapAsset, normalizeMapName, type MapCity } from '@/services/geography/map-library.client';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { number } from '@/shared/format';
import { mapInteractions } from './map-interactions';

type Selection = { state: string; name: string };
export function BrazilAudienceMap({ counts, cities }: { counts: Map<string, number>; cities: MapCity[] }) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [city, setCity] = useState<{ code: number; name: string } | null>(null);
  const [loading, setLoading] = useState(true), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const cityCounts = useMemo(() => cityMapCounts(cities, selection?.state || null), [cities, selection]);
  useEffect(() => {
    const host = container.current;
    if (!host) return;
    const controller = new AbortController();
    // Each draw owns its DOM and event handlers; obsolete asynchronous draws stay detached.
    const canvas = document.createElement('div'); canvas.className = 'audience-library-canvas'; host.replaceChildren(canvas);
    setLoading(true); setFailed(false);
    const values = selection ? cityCounts : counts;
    const maximum = Math.max(1, ...values.values());
    void import('mapa-brasil').then(({ default: draw }) => {
      if (controller.signal.aborted) return;
      draw(canvas, {
        dataPath: '/vendor/mapa-brasil/maps', unidade: selection?.state.toLowerCase() || 'br',
        regiao: selection ? 'municipio' : 'federacao', defaultFillColor: 'var(--surface-secondary, #f0f2f5)', defaultStrokeColor: 'var(--surface, #fff)',
        unidadeData: Promise.resolve([]),
        dataFileLoader: (json, path) => loadMapAsset(json, path, controller.signal).catch(error => {
          if (!controller.signal.aborted) { setFailed(true); setLoading(false); }
          throw error;
        }),
        onClick: unit => {
          if (selection) setCity({ code: unit.codIbge, name: unit.nomUnidade });
          else {
            const state = Object.entries(stateIds).find(([, code]) => Number(code) === unit.codIbge)?.[0];
            if (state) { setCity(null); setSelection({ state, name: geography.states.find(row => row.code === state)?.name || unit.nomUnidade }); }
          }
        },
        onDrawComplete: (element, units) => {
          if (controller.signal.aborted) return;
          const original = element.querySelector('svg');
          if (!original) { setFailed(true); setLoading(false); return; }
          const svg = original.cloneNode(true) as SVGSVGElement;
          original.parentElement!.replaceChildren(svg);
          const paths = Array.from(svg.querySelectorAll<SVGPathElement>('g > path'));
          paths.forEach((path, index) => {
            const unit = units[index];
            const code = Number(unit[selection ? 'CD_GEOCMU' : 'CD_GEOCUF']);
            const state = Object.entries(stateIds).find(([, id]) => Number(id) === code)?.[0];
            const label = unit[selection ? 'NM_MUNICIP' : 'NM_ESTADO'];
            const value = values.get(selection ? normalizeMapName(label) : state || '');
            path.style.fill = value === undefined ? 'var(--surface-secondary, #f0f2f5)' : 'var(--accent)';
            path.style.fillOpacity = value === undefined ? '1' : String(.2 + .8 * value / maximum);
            path.style.stroke = 'var(--border, #d8dde5)'; path.style.strokeWidth = '.65'; path.setAttribute('vector-effect', 'non-scaling-stroke');
            const description = `${label}: ${value === undefined ? 'sem dados informados' : `${number(value)} contas`}`;
            path.querySelector('title')?.remove();
            path.onclick = () => {
              if (selection) setCity({ code, name: label });
              else if (state) { setCity(null); setSelection({ state, name: geography.states.find(row => row.code === state)?.name || label }); }
            };
            path.setAttribute('aria-label', description); path.setAttribute('role', 'button'); path.setAttribute('tabindex', '0');
            path.onkeydown = event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); path.dispatchEvent(new MouseEvent('click', { bubbles: true })); } };
            if (city && code !== city.code) path.style.display = 'none';
          });
          mapInteractions(svg, canvas);
          const group = svg.querySelector('g');
          if (city && group) { const box = group.getBBox(); const padding = Math.max(box.width, box.height) * .06;
            svg.setAttribute('viewBox', `${box.x - padding} ${box.y - padding} ${box.width + 2 * padding} ${box.height + 2 * padding}`); }
          svg.setAttribute('role', 'group');
          svg.setAttribute('aria-label', city ? `Mapa de ${city.name}` : selection ? `Mapa municipal de ${selection.name}` : 'Mapa do Brasil');
          setLoading(false);
        },
      });
    }).catch(() => { if (!controller.signal.aborted) { setFailed(true); setLoading(false); } });
    return () => { controller.abort(); canvas.remove(); };
  }, [selection, city, counts, cityCounts, attempt]);
  return <div className="brazil-audience-map audience-library-map">
    {selection && <div className="municipal-map-heading"><Button size="small" type="text" icon={<ArrowLeft size={14} />} onClick={() => { if (city) setCity(null); else setSelection(null); }}>Voltar</Button><strong>{city?.name || selection.name}</strong></div>}
    <div className="audience-library-body"><div ref={container} className="audience-library-host" style={{ opacity: loading || failed ? 0 : 1 }} />
      {loading && <div className="audience-map-loading"><MetricLoadingShape variant="map" /></div>}
      {failed && <div className="audience-map-loading"><Button size="small" onClick={() => setAttempt(value => value + 1)}>Tentar carregar o mapa novamente</Button></div>}
    </div>
    <div className="demographic-map-legend"><span>Menos</span><i aria-hidden="true" /><span>Mais</span></div>
  </div>;
}
