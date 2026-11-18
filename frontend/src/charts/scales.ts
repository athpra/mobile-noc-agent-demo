// Small, dependency-free versions of the scale and curve helpers the
// Vega-Lite charts used (d3's linear ticks, time ticks and curveMonotoneX).

export type Point = readonly [x: number, y: number]

/** Linear map from a domain to a range, optionally clamped to the range. */
export function linear(domain: readonly [number, number], range: readonly [number, number], clamp = false) {
  const [d0, d1] = domain
  const [r0, r1] = range
  const span = d1 - d0 || 1
  return (value: number) => {
    const t = (value - d0) / span
    return r0 + (clamp ? Math.min(1, Math.max(0, t)) : t) * (r1 - r0)
  }
}

/** Round tick values inside [lo, hi], about `count` of them (d3's tick step rule). */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  const raw = (hi - lo) / Math.max(1, count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const error = raw / power
  const step = power * (error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1)
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(Number(v.toFixed(10)))
  }
  return ticks
}

/** "HH:MM" to minutes after midnight. */
export const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** Minutes after midnight to "HH:MM". */
export const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.round(minutes % 60)).padStart(2, '0')}`

// The intervals d3's time scale chooses from, in minutes (no 2-hour step).
const TIME_STEPS = [1, 5, 15, 30, 60, 180, 360, 720]

/** Time-of-day ticks the way d3/Vega-Lite pick them for `tickCount`. */
export function timeTicks(start: number, end: number, count: number): number[] {
  const target = (end - start) / Math.max(1, count)
  const i = TIME_STEPS.findIndex((s) => s >= target)
  let step: number
  if (i <= 0) step = TIME_STEPS[i === -1 ? TIME_STEPS.length - 1 : 0] as number
  else {
    const below = TIME_STEPS[i - 1] as number
    const above = TIME_STEPS[i] as number
    step = target / below < above / target ? below : above
  }
  const ticks: number[] = []
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) ticks.push(t)
  return ticks
}

const sign = (v: number) => (v < 0 ? -1 : 1)

/**
 * SVG path through points with monotone cubic interpolation in x
 * (Steffen 1990), a port of d3's curveMonotoneX: the line never overshoots
 * between ROPs, so a dip is drawn exactly as deep as the data.
 */
export function monotonePath(points: readonly Point[]): string {
  const n = points.length
  const first = points[0]
  if (!first) return ''
  const fmt = (v: number) => Number(v.toFixed(2))
  if (n < 3) return points.map(([x, y], i) => `${i ? 'L' : 'M'}${fmt(x)},${fmt(y)}`).join('')

  const at = (i: number) => points[i] as Point
  const tangents = new Array<number>(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const [x0, y0] = at(i - 1)
    const [x1, y1] = at(i)
    const [x2, y2] = at(i + 1)
    const h0 = x1 - x0
    const h1 = x2 - x1
    const s0 = (y1 - y0) / (h0 || (h1 < 0 ? -0 : 0))
    const s1 = (y2 - y1) / (h1 || (h0 < 0 ? -0 : 0))
    const p = (s0 * h1 + s1 * h0) / (h0 + h1)
    tangents[i] = (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0
  }
  // One-sided slopes at the ends.
  const end = (a: Point, b: Point, t: number) => {
    const h = b[0] - a[0]
    return h ? ((3 * (b[1] - a[1])) / h - t) / 2 : t
  }
  tangents[0] = end(at(0), at(1), tangents[1] as number)
  tangents[n - 1] = end(at(n - 2), at(n - 1), tangents[n - 2] as number)

  let d = `M${fmt(first[0])},${fmt(first[1])}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = at(i)
    const [x1, y1] = at(i + 1)
    const dx = (x1 - x0) / 3
    const t0 = tangents[i] as number
    const t1 = tangents[i + 1] as number
    d += `C${fmt(x0 + dx)},${fmt(y0 + dx * t0)},${fmt(x1 - dx)},${fmt(y1 - dx * t1)},${fmt(x1)},${fmt(y1)}`
  }
  return d
}

/** Splits a series at missing values, so a gap is drawn as a gap. */
export function segments<T>(items: readonly T[], defined: (item: T) => boolean): T[][] {
  const out: T[][] = []
  let current: T[] = []
  for (const item of items) {
    if (defined(item)) current.push(item)
    else if (current.length) {
      out.push(current)
      current = []
    }
  }
  if (current.length) out.push(current)
  return out
}
