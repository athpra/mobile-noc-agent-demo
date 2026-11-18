import { ArrowDown, ArrowUp, Download } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { api } from '../api.ts'
import { KpiTrendChart } from '../charts/KpiTrendChart.tsx'
import { NetworkMap } from '../charts/NetworkMap.tsx'
import { Sparkline } from '../charts/Sparkline.tsx'
import type { Alarm, AppState, CellDetail, KpiTile, PresenterView } from '../types.ts'
import { EmptyState, Markdown, SectionTitle } from './ui.tsx'

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: '#d03b3b',
  MAJOR: '#ec835a',
  MINOR: '#fab219',
  WARNING: '#5c6b7a',
}

type Tab = 'network' | 'alarms' | 'audit' | 'presenter'

interface Props {
  sessionId: string
  state: AppState
  presenter: boolean
  cell: string
  detail: CellDetail | null
  detailLoading: boolean
  onSelectCell: (cell: string) => void
}

/** Right column: the network, alarms, the audit log and (presenter mode) the answer. */
export function SidePanels({ sessionId, state, presenter, cell, detail, detailLoading, onSelectCell }: Props) {
  const [chosen, setChosen] = useState<Tab>('network')
  const tabs: { id: Tab; label: string }[] = [
    { id: 'network', label: 'Network' },
    { id: 'alarms', label: 'Alarms' },
    { id: 'audit', label: `Audit (${state.audit.count})` },
    ...(presenter ? [{ id: 'presenter' as const, label: 'Presenter' }] : []),
  ]
  const tab = tabs.some((t) => t.id === chosen) ? chosen : 'network'
  const buttons = useRef(new Map<Tab, HTMLButtonElement>())

  const onKeyDown = (event: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab)
    const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!move) return
    const next = tabs[(i + move + tabs.length) % tabs.length]
    if (next) {
      setChosen(next.id)
      buttons.current.get(next.id)?.focus()
    }
  }

  return (
    <section className="side-panels" aria-label="Network panels">
      <div className="tabs" role="tablist" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              if (el) buttons.current.set(t.id, el)
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="tab"
            onClick={() => setChosen(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'network' && (
          <NetworkPanel state={state} presenter={presenter} cell={cell} detail={detail} loading={detailLoading} onSelectCell={onSelectCell} />
        )}
        {tab === 'alarms' && (
          <>
            <SectionTitle title="Fault management" note={`${state.alarms.active} active`} />
            <AlarmList alarms={state.alarms.items} />
          </>
        )}
        {tab === 'audit' && <AuditPanel sessionId={sessionId} state={state} />}
        {tab === 'presenter' && state.presenter && <PresenterPanel view={state.presenter} />}
      </div>
    </section>
  )
}

function NetworkPanel({
  state,
  presenter,
  cell,
  detail,
  loading,
  onSelectCell,
}: Omit<Props, 'sessionId' | 'detailLoading'> & { loading: boolean }) {
  const { network } = state
  const cellIds = network.cells.map((c) => c.cell_id).sort()
  // While another cell loads, the previous one stays on screen, dimmed.
  const shown = detail
  return (
    <>
      <SectionTitle title="Radio network" note="click a sector to inspect it" />
      <NetworkMap cells={network.cells} selected={cell} conflicts={presenter ? network.conflicts : null} onSelect={onSelectCell} />

      <label className="field">
        Cell
        <select value={cell} onChange={(e) => onSelectCell(e.target.value)}>
          {cellIds.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      </label>

      {shown && shown.tiles && (
        <div className={loading ? 'refetching' : undefined} aria-busy={loading}>
          <div className="kpi-tiles">
            {shown.tiles.map((t) => (
              <KpiTileView key={t.label} tile={t} />
            ))}
          </div>
          <p className="caption">
            Change in percentage points vs the 00:00-07:00 average, before the fault. Grey means within normal ROP-to-ROP
            variation.
          </p>

          <SectionTitle title={`Handover success · ${shown.cell_id}`} note={`15-min ROPs · latest ${shown.latest_rop ?? ''}`} />
          <KpiTrendChart
            kpis={shown.kpis}
            events={shown.events}
            targetPct={network.ho_target_pct}
            criticalPct={network.ho_critical_pct}
          />
        </div>
      )}
    </>
  )
}

function deltaTone(tile: KpiTile): 'good' | 'bad' | 'off' {
  if (!tile.delta || tile.delta_color === 'off') return 'off'
  const up = !tile.delta.startsWith('-')
  return up === (tile.delta_color === 'normal') ? 'good' : 'bad'
}

function KpiTileView({ tile }: { tile: KpiTile }) {
  const tone = deltaTone(tile)
  const Arrow = tile.delta?.startsWith('-') ? ArrowDown : ArrowUp
  return (
    <div className="tile">
      <div className="tile-label">{tile.label}</div>
      <div className="tile-value">{tile.value}</div>
      {tile.delta && (
        <div className={`tile-delta ${tone}`}>
          <Arrow size={14} aria-hidden="true" /> {tile.delta}
          <span className="sr-only"> percentage points vs the night average</span>
        </div>
      )}
      <Sparkline values={tile.trend} kind={tile.chart} />
    </div>
  )
}

function AlarmList({ alarms }: { alarms: Alarm[] }) {
  if (!alarms.length) return <EmptyState title="No alarms." />
  return (
    <ul className="alarms">
      {alarms.map((a) => {
        const color = SEVERITY_COLORS[a.severity] ?? '#5c6b7a'
        const cleared = a.state !== 'ACTIVE'
        return (
          <li key={a.alarm_id} className={`alarm${cleared ? ' cleared' : ''}`} style={{ borderLeftColor: color }}>
            <span className="sev">
              <span className="sev-dot" style={{ background: color }} aria-hidden="true" />
              {a.severity}
            </span>
            <div>
              {a.specific_problem}
              <div className="mo">{a.managed_object}</div>
            </div>
            <span className="t">{cleared ? `${a.raised_at}–${a.cleared_at}` : `since ${a.raised_at}`}</span>
          </li>
        )
      })}
    </ul>
  )
}

function AuditPanel({ sessionId, state }: { sessionId: string; state: AppState }) {
  return (
    <>
      <SectionTitle title="Audit log" note="every tool call and change decision" />
      {state.audit.lines.length ? (
        <div className="audit">
          {state.audit.lines.map((line, i) => (
            <div key={i}>
              {line.time} <b>{line.what}</b> {line.args}
            </div>
          ))}
        </div>
      ) : (
        <EmptyState title="Nothing yet">Tool calls and approvals appear here as the agent works.</EmptyState>
      )}
      <a className="btn wide" href={api.auditUrl(sessionId)} download={`audit-${state.thread_id}.jsonl`}>
        <Download size={16} aria-hidden="true" /> Download audit log (JSON lines)
      </a>
    </>
  )
}

const CHANGE_COLUMNS = ['time', 'cell_id', 'change', 'old_value', 'new_value', 'source']

function PresenterPanel({ view }: { view: PresenterView }) {
  return (
    <>
      <SectionTitle title="Root cause" note="hidden from the agent" />
      <Markdown text={view.summary} />
      {view.conflicts.length ? (
        <ul className="conflicts">
          {view.conflicts.map((c) => (
            <li key={`${c.seen_from}-${c.type}-${c.pci}`}>
              <span className="badge fail">PCI {c.type}</span> seen from <b>{c.seen_from}</b>: PCI {c.pci} on {c.cells.join(', ')}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          <span className="badge pass">No PCI conflicts</span> in the network.
        </p>
      )}
      <SectionTitle title="Configuration changes today" />
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {CHANGE_COLUMNS.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.changes.map((row, i) => (
              <tr key={i}>
                {CHANGE_COLUMNS.map((c) => (
                  <td key={c}>{row[c]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
