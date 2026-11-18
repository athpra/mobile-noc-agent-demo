import type { Metric } from '../types.ts'
import { Help } from './ui.tsx'

/** Network health at a glance: the five tiles under the header. */
export function MetricRow({ metrics }: { metrics: Metric[] }) {
  return (
    <section className="metric-row" aria-label="Network health">
      {metrics.map((m) => (
        <div key={m.label} className="tile">
          <div className="tile-label">
            {m.label}
            {m.help && <Help text={m.help} />}
          </div>
          <div className="tile-value">{m.value}</div>
        </div>
      ))}
    </section>
  )
}
