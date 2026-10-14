export function ChartSkeleton({ bars = false, lineOnly = false, sentiment = false }: { bars?: boolean; lineOnly?: boolean; sentiment?: boolean }) {
  return <svg className="chart-skeleton-shape" viewBox="0 0 800 210" preserveAspectRatio="none" aria-hidden="true">
    {[25, 75, 125, 175].map(y => <g key={y}><rect x="3" y={y - 4} width="35" height="7" rx="3" /><line x1="50" x2="790" y1={y} y2={y} /></g>)}
    {sentiment ? <>
      <path d="M50 145 C140 80 180 125 240 110 S350 160 440 95 S560 120 630 85 S730 65 790 100 L790 175 L50 175Z" />
      <path stroke="#e2e2dd" fillOpacity=".5" d="M50 160 C140 120 180 150 240 140 S350 170 440 120 S560 160 630 140 S730 125 790 160 L790 175 L50 175Z" />
      <path fillOpacity=".3" d="M50 175 C180 172 180 150 240 160 S350 175 440 165 S560 175 630 170 S730 165 790 175Z" />
    </> : bars ? [75, 110, 90, 125, 100, 65, 55].map((height, index) => <rect key={index} x={80 + index * 98} y={175 - height} width="40" height={height} rx="5" />) :
      <path fill={lineOnly ? 'none' : undefined} stroke={lineOnly ? '#e2e2dd' : undefined} strokeWidth={lineOnly ? 2 : undefined} d={lineOnly ? 'M50 145 C140 80 180 125 240 110 S350 160 440 95 S560 120 630 85 S730 65 790 100' : "M50 170 C140 165 180 145 240 150 S350 105 440 115 S560 75 630 85 S730 45 790 50 L790 175 L50 175Z"} />}
    {Array.from({ length: 7 }, (_, index) => <rect key={index} x={70 + index * 102} y="193" width="30" height="7" rx="3" />)}
  </svg>;
}
