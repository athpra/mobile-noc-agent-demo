import { useElementWidth } from '../hooks/useElementWidth.ts'
import { linear, segments } from './scales.ts'
import { INK_MUTED, SERIES, SURFACE } from './theme.ts'

const HEIGHT = 34
const PAD = 4

/**
 * Tile trend: the last ROPs in a de-emphasised tone, the latest one marked
 * in the series colour. `area` adds a faint wash under the line.
 */
export function Sparkline({ values, kind }: { values: (number | null)[]; kind: 'line' | 'area' }) {
  const [ref, width] = useElementWidth<HTMLDivElement>(160)
  const known = values.filter((v): v is number => v !== null)
  if (known.length < 2) return <div ref={ref} className="sparkline" style={{ height: HEIGHT }} />

  const lo = Math.min(...known)
  const hi = Math.max(...known)
  const pad = (hi - lo) * 0.1 || 1
  const x = linear([0, values.length - 1], [PAD, width - PAD])
  const y = linear([lo - pad, hi + pad], [HEIGHT - PAD, PAD])
  const indexed = values.map((v, i) => ({ v, i }))
  const runs = segments(indexed, (p) => p.v !== null).map((run) => run.map((p) => [x(p.i), y(p.v as number)] as const))
  const lastIndex = values.length - 1 - [...values].reverse().findIndex((v) => v !== null)
  const last = values[lastIndex] as number

  return (
    <div ref={ref} className="sparkline" aria-hidden="true">
      <svg width={width} height={HEIGHT}>
        {runs.map((pts, i) => {
          const line = pts.map(([px, py], j) => `${j ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('')
          const first = pts[0] as readonly [number, number]
          const end = pts[pts.length - 1] as readonly [number, number]
          return (
            <g key={i}>
              {kind === 'area' && (
                <path d={`${line}L${end[0].toFixed(1)},${HEIGHT}L${first[0].toFixed(1)},${HEIGHT}Z`} fill={SERIES} opacity={0.1} />
              )}
              <path d={line} fill="none" stroke={INK_MUTED} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          )
        })}
        <circle cx={x(lastIndex)} cy={y(last)} r={3} fill={SERIES} stroke={SURFACE} strokeWidth={1.5} />
      </svg>
    </div>
  )
}
