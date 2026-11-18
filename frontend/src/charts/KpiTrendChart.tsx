import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useElementWidth } from '../hooks/useElementWidth.ts'
import type { ChangeEvent, KpiPoint } from '../types.ts'
import { hhmm, linear, minutesOf, monotonePath, niceTicks, segments, timeTicks } from './scales.ts'
import { CHANGE, GRID, INK, INK_MUTED, SERIES, SURFACE } from './theme.ts'

const PLOT_HEIGHT = 240
const M = { top: 8, right: 12, bottom: 26, left: 46 }

interface Props {
  kpis: KpiPoint[]
  events: ChangeEvent[]
  targetPct: number
  criticalPct: number
}

interface Row extends KpiPoint {
  t: number
}

/**
 * Handover success per ROP with the target line, CM change markers and a
 * hover (or arrow-key) readout. One series, so no legend: the section title
 * names it.
 */
export function KpiTrendChart({ kpis, events, targetPct, criticalPct }: Props) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const [eventHover, setEventHover] = useState<number | null>(null)

  const plotW = Math.max(120, width - M.left - M.right)
  const rows: Row[] = useMemo(() => kpis.map((k) => ({ ...k, t: minutesOf(k.rop_start) })), [kpis])

  const chart = useMemo(() => {
    const values = rows.map((r) => r.ho_sr_pct).filter((v): v is number => v !== null)
    const lo = Math.min(criticalPct - 5, Math.floor(Math.min(...values, 100)) - 3)
    const eventTimes = events.map((e) => minutesOf(e.time))
    const t0 = Math.min(...rows.map((r) => r.t), ...eventTimes)
    const t1 = Math.max(...rows.map((r) => r.t), ...eventTimes)
    const x = linear([t0, t1], [0, plotW])
    const y = linear([lo, 100.5], [PLOT_HEIGHT, 0], true)
    const lines = segments(rows, (r) => r.ho_sr_pct !== null).map((seg) =>
      monotonePath(seg.map((r) => [x(r.t), y(r.ho_sr_pct as number)] as const)),
    )
    let xTicks = timeTicks(t0, t1, 8)
    if (xTicks.length > 1 && plotW / xTicks.length < 42) xTicks = xTicks.filter((_, i) => i % 2 === 0)
    // Labels near the right edge go on the left of their marker so they stay inside the plot.
    const dataStart = Math.min(...rows.map((r) => r.t))
    const dataEnd = Math.max(...rows.map((r) => r.t))
    const lateAfter = dataStart + (dataEnd - dataStart) * 0.6
    return { lo, x, y, lines, xTicks, yTicks: niceTicks(lo, 100.5, 5), t0, lateAfter }
  }, [rows, events, plotW, criticalPct])

  const nearest = (px: number) => {
    let best = 0
    rows.forEach((r, i) => {
      if (Math.abs(chart.x(r.t) - px) < Math.abs(chart.x((rows[best] as Row).t) - px)) best = i
    })
    return best
  }

  const onPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setActive(nearest(event.clientX - box.left))
  }

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!rows.length) return
    const last = rows.length - 1
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }
    if (event.key === 'Escape') return setActive(null)
    const delta = step[event.key]
    if (delta === undefined) return
    event.preventDefault()
    setActive((i) => Math.min(last, Math.max(0, (i ?? last) + delta)))
  }

  const point = active === null ? undefined : rows[active]
  const { x, y } = chart

  return (
    <figure className="chart kpi-trend" ref={wrapRef}>
      <svg
        width={width}
        height={PLOT_HEIGHT + M.top + M.bottom}
        role="group"
        tabIndex={0}
        aria-label="Handover success per 15-minute ROP. Use the left and right arrow keys to read values."
        onKeyDown={onKeyDown}
        onFocus={() => setActive((i) => i ?? rows.length - 1)}
        onBlur={() => setActive(null)}
      >
        <g transform={`translate(${M.left},${M.top})`}>
          {chart.yTicks.map((v) => (
            <g key={v} transform={`translate(0,${y(v)})`}>
              <line x2={plotW} stroke={GRID} strokeWidth={1} />
              <text x={-8} className="axis-label" fill={INK_MUTED} textAnchor="end" dominantBaseline="central">
                {v}
              </text>
            </g>
          ))}
          <text
            transform={`translate(${-M.left + 10},${PLOT_HEIGHT / 2}) rotate(-90)`}
            className="axis-label"
            fill={INK_MUTED}
            textAnchor="middle"
          >
            HO success %
          </text>

          <line y1={PLOT_HEIGHT} x2={plotW} y2={PLOT_HEIGHT} stroke={GRID} />
          {chart.xTicks.map((t) => (
            <g key={t} transform={`translate(${x(t)},${PLOT_HEIGHT})`}>
              <line y2={5} stroke={GRID} />
              <text y={17} className="axis-label" fill={INK_MUTED} textAnchor="middle">
                {hhmm(t)}
              </text>
            </g>
          ))}

          <line y1={y(targetPct)} x2={plotW} y2={y(targetPct)} stroke={INK_MUTED} strokeDasharray="3 3" strokeWidth={1} />
          <text x={x(chart.t0) + 2} y={y(targetPct) + 4} className="chart-note" fill={INK_MUTED} dominantBaseline="hanging">
            target {targetPct.toFixed(0)}%
          </text>

          {chart.lines.map((d, i) => (
            <path key={i} d={d} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}

          {events.map((e) => {
            const ex = x(minutesOf(e.time))
            const late = minutesOf(e.time) > chart.lateAfter
            return (
              <g key={`${e.time}-${e.label}`}>
                <line x1={ex} x2={ex} y2={PLOT_HEIGHT} stroke={CHANGE} strokeWidth={1.5} strokeDasharray="2 2" />
                <text
                  x={ex + (late ? -4 : 4)}
                  y={4}
                  className="chart-note"
                  fill={INK}
                  textAnchor={late ? 'end' : 'start'}
                  dominantBaseline="hanging"
                >
                  {e.short}
                </text>
              </g>
            )
          })}

          <rect
            width={plotW}
            height={PLOT_HEIGHT}
            fill="transparent"
            style={{ pointerEvents: eventHover === null ? 'all' : 'none' }}
            onPointerMove={onPointerMove}
            onPointerLeave={() => setActive(null)}
          />
          {/* Event hit areas sit above the hover layer. */}
          {events.map((e, i) => (
            <rect
              key={`hit-${e.time}-${e.label}`}
              x={x(minutesOf(e.time)) - 6}
              width={12}
              height={PLOT_HEIGHT}
              fill="transparent"
              onPointerEnter={() => setEventHover(i)}
              onPointerLeave={() => setEventHover(null)}
            />
          ))}

          {point && (
            <g pointerEvents="none">
              <line x1={x(point.t)} x2={x(point.t)} y2={PLOT_HEIGHT} stroke={INK_MUTED} strokeWidth={1} />
              {point.ho_sr_pct !== null && (
                <circle cx={x(point.t)} cy={y(point.ho_sr_pct)} r={4.7} fill={SERIES} stroke={SURFACE} strokeWidth={2} />
              )}
            </g>
          )}
        </g>
      </svg>

      {point && (
        <Tooltip left={M.left + x(point.t)} top={M.top + (point.ho_sr_pct === null ? 20 : y(point.ho_sr_pct))} width={width}>
          <div className="tooltip-title">ROP {point.rop_start}</div>
          <div className="tooltip-row">
            <span className="line-key" style={{ background: SERIES }} />
            <strong>{point.ho_sr_pct?.toFixed(1) ?? 'n/a'}</strong>
            <span>HO success %</span>
          </div>
          <div className="tooltip-row">
            <span className="line-key" />
            <strong>{point.drop_rate_pct?.toFixed(2) ?? 'n/a'}</strong>
            <span>Drop rate %</span>
          </div>
        </Tooltip>
      )}
      {eventHover !== null && events[eventHover] && (
        <Tooltip left={M.left + x(minutesOf(events[eventHover].time))} top={M.top + 24} width={width}>
          <div className="tooltip-title">{events[eventHover].time}</div>
          <div className="tooltip-row">
            <span className="line-key" style={{ background: CHANGE }} />
            <strong>{events[eventHover].label}</strong>
          </div>
        </Tooltip>
      )}

      <table className="sr-only">
        <caption>Handover success and drop rate per ROP</caption>
        <thead>
          <tr>
            <th scope="col">ROP</th>
            <th scope="col">HO success %</th>
            <th scope="col">Drop rate %</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rop_start}>
              <th scope="row">{r.rop_start}</th>
              <td>{r.ho_sr_pct?.toFixed(1) ?? 'n/a'}</td>
              <td>{r.drop_rate_pct?.toFixed(2) ?? 'n/a'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Tooltip({ left, top, width, children }: { left: number; top: number; width: number; children: ReactNode }) {
  const flip = left > width - 200
  return (
    <div
      className="chart-tooltip"
      role="tooltip"
      style={{ top: Math.max(0, top - 30), left: flip ? undefined : left + 12, right: flip ? width - left + 12 : undefined }}
    >
      {children}
    </div>
  )
}
