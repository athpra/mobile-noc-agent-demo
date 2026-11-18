import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useElementWidth } from '../hooks/useElementWidth.ts'
import type { CellHealth, PciConflicts } from '../types.ts'
import { linear } from './scales.ts'
import { INK, INK_MUTED, LEGEND_STATUSES, MAP_FILLS, STATUS_COLORS, STATUS_GLYPHS, SURFACE } from './theme.ts'

const HEIGHT = 400
const SECTOR_HALF_WIDTH_DEG = 50
const MACRO_RADIUS_PX = 30
const SMALL_RADIUS_PX = 10
const SMALL_HIT_RADIUS_PX = 14 // hit area larger than the 10px small-cell dot
const LINK_OFFSET_KM = 0.17
// Status glyph position along the sector, as a share of its radius: inside the
// wedge, short of where presenter-mode clash lines start.
const GLYPH_AT = 0.42

interface Props {
  cells: CellHealth[]
  selected: string
  /** Presenter view: draws the PCI clash between cells. */
  conflicts: PciConflicts | null
  onSelect: (cellId: string) => void
}

interface Placed extends CellHealth {
  px: number
  py: number
  r: number
}

const rad = (deg: number) => (deg * Math.PI) / 180

/** Pie wedge from the site centre; angles clockwise from north, like an azimuth. */
function wedgePath(cx: number, cy: number, r: number, t0: number, t1: number) {
  const x0 = cx + r * Math.sin(t0)
  const y0 = cy - r * Math.cos(t0)
  const x1 = cx + r * Math.sin(t1)
  const y1 = cy - r * Math.cos(t1)
  const large = t1 - t0 > Math.PI ? 1 : 0
  return `M${cx},${cy}L${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}Z`
}

const hoLabel = (v: number | null) => (v === null ? 'n/a' : `${v.toFixed(1)}%`)

/**
 * The radio network: every cell is a sector wedge at its site, coloured by
 * handover success in the latest ROP, so the fault appears and clears on the
 * map. Clicking (or Enter on) a wedge selects the cell.
 */
export function NetworkMap({ cells, selected, conflicts, onSelect }: Props) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>()
  const [hover, setHover] = useState<string | null>(null)
  const wedgeRefs = useRef(new Map<string, SVGGElement>())

  const { placed, byId, sites, toPx } = useMemo(() => {
    const xMax = Math.max(...cells.map((c) => c.x))
    const yMax = Math.max(...cells.map((c) => c.y))
    const sx = linear([-0.6, xMax + 0.6], [0, width])
    const sy = linear([-0.6, yMax + 0.75], [HEIGHT, 0])
    const placedCells: Placed[] = cells.map((c) => ({
      ...c,
      px: sx(c.x),
      py: sy(c.y),
      r: c.kind === 'small' ? SMALL_RADIUS_PX : MACRO_RADIUS_PX,
    }))
    const siteMap = new Map<string, Placed>()
    for (const c of placedCells) if (c.kind === 'macro' && !siteMap.has(c.site_id)) siteMap.set(c.site_id, c)
    return {
      placed: placedCells,
      byId: new Map(placedCells.map((c) => [c.cell_id, c])),
      sites: [...siteMap.values()],
      toPx: (x: number, y: number) => [sx(x), sy(y)] as const,
    }
  }, [cells, width])

  const order = useMemo(() => [...placed].sort((a, b) => a.cell_id.localeCompare(b.cell_id)), [placed])

  // Dashed links from the confused cell to each cell sharing the PCI.
  const links = useMemo(() => {
    if (!conflicts) return []
    const point = (c: Placed) => {
      if (c.kind === 'small') return [c.px, c.py] as const
      const a = rad(c.azimuth)
      return toPx(c.x + LINK_OFFSET_KM * Math.sin(a), c.y + LINK_OFFSET_KM * Math.cos(a))
    }
    const out: { key: string; from: readonly [number, number]; to: readonly [number, number]; toSmall: boolean; label: string }[] = []
    for (const [seenFrom, issues] of Object.entries(conflicts)) {
      const source = byId.get(seenFrom)
      if (!source) continue
      for (const issue of issues) {
        for (const target of issue.cells) {
          const t = byId.get(target)
          if (target === seenFrom || !t) continue
          out.push({ key: `${seenFrom}>${target}`, from: point(source), to: point(t), toSmall: t.kind === 'small', label: `PCI ${issue.pci}` })
        }
      }
    }
    return out
  }, [conflicts, byId, toPx])

  const hovered = hover ? byId.get(hover) : undefined

  const onKey = (event: KeyboardEvent<SVGGElement>, cellId: string) => {
    const i = order.findIndex((c) => c.cell_id === cellId)
    let next: Placed | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = order[(i + 1) % order.length]
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = order[(i - 1 + order.length) % order.length]
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(cellId)
      return
    } else return
    event.preventDefault()
    if (next) wedgeRefs.current.get(next.cell_id)?.focus()
  }

  // One tab stop for the map; arrow keys move between cells.
  const focusable = byId.has(selected) ? selected : order[0]?.cell_id

  return (
    <figure className="chart network-map" ref={wrapRef}>
      <svg
        width={width}
        height={HEIGHT}
        role="group"
        aria-label="Sector map of the radio network. Use the arrow keys to move between cells and Enter to select one."
      >
        {sites.map((s) => (
          <circle key={`dot-${s.site_id}`} cx={s.px} cy={s.py} r={2.65} fill={INK} opacity={0.9} />
        ))}

        {placed.map((c) => {
          const isSelected = c.cell_id === selected
          const fill = MAP_FILLS[c.status]
          const glyph = STATUS_GLYPHS[c.status]
          const shape =
            c.kind === 'small' ? null : wedgePath(c.px, c.py, c.r, rad(c.azimuth - SECTOR_HALF_WIDTH_DEG), rad(c.azimuth + SECTOR_HALF_WIDTH_DEG))
          const glyphAt =
            c.kind === 'small'
              ? ([c.px, c.py] as const)
              : ([c.px + c.r * GLYPH_AT * Math.sin(rad(c.azimuth)), c.py - c.r * GLYPH_AT * Math.cos(rad(c.azimuth))] as const)
          return (
            <g
              key={c.cell_id}
              ref={(el) => {
                if (el) wedgeRefs.current.set(c.cell_id, el)
                else wedgeRefs.current.delete(c.cell_id)
              }}
              className="sector"
              role="button"
              tabIndex={c.cell_id === focusable ? 0 : -1}
              aria-label={`${c.cell_id}: ${c.status}, handover success ${hoLabel(c.ho_sr_pct)}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(c.cell_id)}
              onKeyDown={(e) => onKey(e, c.cell_id)}
              onPointerEnter={() => setHover(c.cell_id)}
              onPointerLeave={() => setHover((h) => (h === c.cell_id ? null : h))}
              onFocus={() => setHover(c.cell_id)}
              onBlur={() => setHover((h) => (h === c.cell_id ? null : h))}
            >
              {shape ? (
                <path d={shape} fill={fill} stroke={SURFACE} strokeWidth={1.5} />
              ) : (
                <>
                  <circle cx={c.px} cy={c.py} r={SMALL_HIT_RADIUS_PX} fill="transparent" />
                  <circle cx={c.px} cy={c.py} r={c.r} fill={fill} stroke={SURFACE} strokeWidth={1.5} />
                </>
              )}
              {glyph && (
                <text
                  x={glyphAt[0]}
                  y={glyphAt[1]}
                  className="sector-glyph"
                  fill={glyph.ink}
                  textAnchor="middle"
                  dominantBaseline="central"
                  aria-hidden="true"
                >
                  {glyph.glyph}
                </text>
              )}
              {isSelected &&
                (shape ? (
                  <path d={shape} fill="none" stroke={INK} strokeWidth={2.5} />
                ) : (
                  <circle cx={c.px} cy={c.py} r={c.r} fill="none" stroke={INK} strokeWidth={2.5} />
                ))}
            </g>
          )
        })}

        {sites.map((s) => (
          <text key={`label-${s.site_id}`} x={s.px} y={s.py - 38} className="map-label" fill={INK_MUTED} textAnchor="middle" dominantBaseline="central">
            {s.site_id}
          </text>
        ))}
        {placed
          .filter((c) => c.kind === 'small')
          .map((c) => (
            <text key={`label-${c.cell_id}`} x={c.px + 9} y={c.py - 9} className="map-label" fill={INK} dominantBaseline="central">
              {c.cell_id}
            </text>
          ))}

        {links.map((l) => (
          <line
            key={l.key}
            x1={l.from[0]}
            y1={l.from[1]}
            x2={l.to[0]}
            y2={l.to[1]}
            stroke={STATUS_COLORS.Critical}
            strokeWidth={2}
            strokeDasharray="5 4"
            pointerEvents="none"
          />
        ))}
        {links.map((l) => {
          // The tag sits just past the link's end, away from the confused cell, so it never covers
          // it; at a small cell it goes below right, clear of the cell's name (drawn above right).
          const dx = l.to[0] - l.from[0]
          const dy = l.to[1] - l.from[1]
          const len = Math.hypot(dx, dy) || 1
          const [tx, ty] = l.toSmall
            ? [l.to[0] + 34, l.to[1] + 18]
            : [l.to[0] + (dx / len) * 34, l.to[1] + (dy / len) * 16]
          return (
          <g key={`tag-${l.key}`} transform={`translate(${tx},${ty})`} pointerEvents="none">
            <rect x={-25} y={-9} width={50} height={18} rx={5} fill={SURFACE} stroke={STATUS_COLORS.Critical} strokeWidth={1.5} />
            <text className="map-tag" fill={INK} textAnchor="middle" dominantBaseline="central">
              {l.label}
            </text>
          </g>
          )
        })}
      </svg>

      {hovered && <MapTooltip cell={hovered} width={width} />}

      <figcaption className="legend">
        {LEGEND_STATUSES.map((s) => (
          <span key={s} className="legend-item">
            <span className="legend-swatch" style={{ background: MAP_FILLS[s], color: STATUS_GLYPHS[s]?.ink }} aria-hidden="true">
              {STATUS_GLYPHS[s]?.glyph}
            </span>
            {s}
          </span>
        ))}
      </figcaption>

      <table className="sr-only">
        <caption>Cells, status and latest-ROP KPIs</caption>
        <thead>
          <tr>
            <th scope="col">Cell</th>
            <th scope="col">Status</th>
            <th scope="col">HO success</th>
            <th scope="col">Drop rate %</th>
            <th scope="col">PRB util DL %</th>
            <th scope="col">PCI</th>
          </tr>
        </thead>
        <tbody>
          {order.map((c) => (
            <tr key={c.cell_id}>
              <th scope="row">{c.cell_id}</th>
              <td>{c.status}</td>
              <td>{hoLabel(c.ho_sr_pct)}</td>
              <td>{c.drop_rate_pct?.toFixed(2) ?? ''}</td>
              <td>{c.prb_util_dl_pct?.toFixed(0) ?? ''}</td>
              <td>{c.pci}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function MapTooltip({ cell, width }: { cell: Placed; width: number }) {
  const flip = cell.px > width - 190
  const style = {
    left: flip ? undefined : cell.px + cell.r + 10,
    right: flip ? width - cell.px + cell.r + 10 : undefined,
    top: Math.max(4, cell.py - 50),
  }
  const rows: [string, string][] = [
    ['Status', cell.status],
    ['HO success', hoLabel(cell.ho_sr_pct)],
    ['Drop rate %', cell.drop_rate_pct?.toFixed(2) ?? ''],
    ['PRB util DL %', cell.prb_util_dl_pct?.toFixed(0) ?? ''],
    ['PCI', String(cell.pci)],
  ]
  return (
    <div className="chart-tooltip" style={style} role="tooltip">
      <div className="tooltip-title">{cell.cell_id}</div>
      {rows.map(([label, value]) => (
        <div key={label} className="tooltip-row">
          <strong>{value}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  )
}
