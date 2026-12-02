'use client'

/**
 * Tiny dependency-free SVG charts for the AI views. Theme-aware via CSS vars,
 * responsive through a fixed viewBox, and readable without hover tooltips.
 */

export type ForecastChartPoint = {
  hour: number
  delaySeconds: number
  low: number
  high: number
}

export function ForecastChart({
  points,
  height = 180,
  className = '',
}: {
  points: ForecastChartPoint[]
  height?: number
  className?: string
}) {
  if (points.length < 2) {
    return <p className="text-xs text-foreground/40">Not enough forecast points to plot.</p>
  }
  const width = 640
  const padding = { top: 18, right: 14, bottom: 26, left: 34 }
  const plotW = width - padding.left - padding.right
  const plotH = height - padding.top - padding.bottom
  const max = Math.max(...points.map((point) => point.high), 60)
  const min = Math.min(...points.map((point) => point.low), 0)
  const span = Math.max(1, max - min)
  const x = (index: number) => padding.left + (index / (points.length - 1)) * plotW
  const y = (value: number) => padding.top + plotH - ((value - min) / span) * plotH

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.delaySeconds).toFixed(1)}`).join(' ')
  const band = [
    `M${x(0).toFixed(1)},${y(points[0].high).toFixed(1)}`,
    ...points.map((point, index) => `L${x(index).toFixed(1)},${y(point.high).toFixed(1)}`),
    ...[...points].reverse().map((point, reverseIndex) => {
      const index = points.length - 1 - reverseIndex
      return `L${x(index).toFixed(1)},${y(point.low).toFixed(1)}`
    }),
    'Z',
  ].join(' ')
  const peakIndex = points.reduce((best, point, index) => (point.delaySeconds > points[best].delaySeconds ? index : best), 0)
  const gridValues = [0, 0.5, 1].map((fraction) => Math.round(min + span * fraction))

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={`w-full ${className}`}
      role="img"
      aria-label="Predicted junction delay over the next hours"
    >
      {gridValues.map((value) => (
        <g key={value}>
          <line
            x1={padding.left}
            x2={width - padding.right}
            y1={y(value)}
            y2={y(value)}
            style={{ stroke: 'var(--border)' }}
            strokeDasharray="3 4"
          />
          <text x={4} y={y(value) + 3} style={{ fill: 'var(--muted-foreground)' }} fontSize="9">
            {Math.round(value / 60)}m
          </text>
        </g>
      ))}

      <path d={band} style={{ fill: 'var(--brand)' }} opacity={0.14} />
      <path d={line} fill="none" style={{ stroke: 'var(--brand)' }} strokeWidth={2} strokeLinejoin="round" />

      {points.map((point, index) =>
        point.hour % 6 === 0 ? (
          <text key={index} x={x(index)} y={height - 8} fontSize="9" textAnchor="middle" style={{ fill: 'var(--muted-foreground)' }}>
            {String(point.hour).padStart(2, '0')}:00
          </text>
        ) : null,
      )}

      <circle cx={x(peakIndex)} cy={y(points[peakIndex].delaySeconds)} r={3.5} style={{ fill: 'var(--warn)' }} />
      <text
        x={x(peakIndex)}
        y={y(points[peakIndex].delaySeconds) - 7}
        fontSize="9"
        textAnchor={peakIndex > points.length / 2 ? 'end' : 'start'}
        style={{ fill: 'var(--warn)' }}
      >
        peak {Math.round(points[peakIndex].delaySeconds / 6) / 10} min
      </text>
    </svg>
  )
}

export function BarList({
  items,
  valueLabel,
  colorVar = 'var(--brand)',
}: {
  items: { label: string; value: number; hint?: string }[]
  valueLabel?: (value: number) => string
  colorVar?: string
}) {
  if (items.length === 0) return <p className="text-xs text-foreground/40">No data.</p>
  const max = Math.max(...items.map((item) => item.value), 1)
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.label}>
          <div className="flex items-baseline justify-between gap-2 text-[11px]">
            <span className="truncate text-foreground/70">{item.label}</span>
            <span className="shrink-0 font-medium text-foreground/80">
              {valueLabel ? valueLabel(item.value) : item.value}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/6">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.max(2, (item.value / max) * 100)}%`, background: colorVar }}
            />
          </div>
          {item.hint && <div className="mt-0.5 text-[9px] text-foreground/35">{item.hint}</div>}
        </li>
      ))}
    </ul>
  )
}

export function TrainingCurve({
  points,
  height = 150,
}: {
  points: { iteration: number; trainMae: number; valMae: number }[]
  height?: number
}) {
  if (points.length < 2) return <p className="text-xs text-foreground/40">No training history.</p>
  const width = 520
  const padding = { top: 12, right: 12, bottom: 20, left: 30 }
  const plotW = width - padding.left - padding.right
  const plotH = height - padding.top - padding.bottom
  const max = Math.max(...points.map((point) => Math.max(point.trainMae, point.valMae)))
  const x = (index: number) => padding.left + (index / (points.length - 1)) * plotW
  const y = (value: number) => padding.top + plotH - (value / max) * plotH
  const path = (key: 'trainMae' | 'valMae') =>
    points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(' ')

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Training and validation error curve">
        <line x1={padding.left} x2={width - padding.right} y1={padding.top + plotH} y2={padding.top + plotH} style={{ stroke: 'var(--border)' }} />
        <text x={2} y={padding.top + 5} fontSize="9" style={{ fill: 'var(--muted-foreground)' }}>
          {Math.round(max)}s
        </text>
        <text x={2} y={padding.top + plotH} fontSize="9" style={{ fill: 'var(--muted-foreground)' }}>
          0s
        </text>
        <path d={path('valMae')} fill="none" style={{ stroke: 'var(--info)' }} strokeWidth={1.6} />
        <path d={path('trainMae')} fill="none" style={{ stroke: 'var(--brand)' }} strokeWidth={1.6} />
        <text x={width - padding.right} y={height - 4} fontSize="9" textAnchor="end" style={{ fill: 'var(--muted-foreground)' }}>
          {points.length} boosting rounds
        </text>
      </svg>
      <div className="mt-1 flex gap-4 text-[9px] text-foreground/45">
        <span className="flex items-center gap-1">
          <span className="h-0.5 w-3" style={{ background: 'var(--brand)' }} /> train MAE
        </span>
        <span className="flex items-center gap-1">
          <span className="h-0.5 w-3" style={{ background: 'var(--info)' }} /> validation MAE
        </span>
      </div>
    </div>
  )
}
