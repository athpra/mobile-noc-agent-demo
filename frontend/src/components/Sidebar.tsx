import { FlaskConical, MessageSquare, PanelLeftClose, RotateCcw, Shield } from 'lucide-react'
import type { AppState } from '../types.ts'
import { Help } from './ui.tsx'

interface Props {
  state: AppState
  presenter: boolean
  canAsk: boolean
  running: boolean
  onPresenter: (on: boolean) => void
  onReset: () => void
  onAsk: (question: string) => void
  onCollapse: () => void
}

export function Sidebar({ state, presenter, canAsk, running, onPresenter, onReset, onAsk, onCollapse }: Props) {
  const { header } = state
  return (
    <aside className="sidebar" aria-label="Demo controls">
      <button type="button" className="icon-button collapse" onClick={onCollapse} aria-label="Hide sidebar">
        <PanelLeftClose size={18} />
      </button>

      <h3>
        <FlaskConical size={18} aria-hidden="true" /> Scenario
      </h3>
      <div className="card">
        <strong>{state.scenario.title}</strong>
        <p className="caption">Synthetic lab: 12 gNBs, 36 macro cells and one small cell. No real network is connected.</p>
      </div>

      <div className="toggle-row">
        <label className="toggle">
          <input type="checkbox" role="switch" checked={presenter} onChange={(e) => onPresenter(e.target.checked)} />
          <span className="track" aria-hidden="true" />
          Presenter mode
        </label>
        <Help text="Reveals the root cause on the map, the KPI chart and a Presenter tab." />
      </div>
      <button type="button" className="btn wide" onClick={onReset} disabled={running}>
        <RotateCcw size={16} aria-hidden="true" /> Reset scenario
      </button>

      <h3>
        <MessageSquare size={18} aria-hidden="true" /> {state.resolved ? 'Follow up' : 'Try asking'}
      </h3>
      {state.suggestions.map((q) => (
        <button key={q} type="button" className="btn wide question" disabled={!canAsk} onClick={() => onAsk(q)}>
          {q}
        </button>
      ))}

      <h3>
        <Shield size={18} aria-hidden="true" /> Sandbox
      </h3>
      <p className="caption">
        <code>{header.sandbox}</code>
        {header.sandbox_isolated
          ? ': isolated microVM per call.'
          : ': subprocess with CPU and memory limits. Not a security boundary; set E2B_API_KEY for an isolated sandbox.'}
      </p>
    </aside>
  )
}
