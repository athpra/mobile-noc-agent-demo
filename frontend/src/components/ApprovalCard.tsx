import { CircleCheck, CircleX, Diff } from 'lucide-react'
import { useState } from 'react'
import type { Approval } from '../types.ts'
import { CodeBlock } from './ui.tsx'

const BADGES = { pass: '✓ PASS', warn: '! WARN', fail: '✕ FAIL' } as const

interface Props {
  approval: Approval
  /** A decision is being applied: the buttons are disabled. */
  busy: boolean
  onDecide: (approved: boolean, comment: string) => void
}

/**
 * The change the agent proposed, with the guardrail results and the config
 * diff. Nothing is applied until the engineer approves it here; the server
 * records who approved (see approver_name() in app.py).
 */
export function ApprovalCard({ approval: p, busy, onDecide }: Props) {
  const [comment, setComment] = useState('')
  return (
    <section className="approval" aria-label="Approval needed">
      <span className="tag">Approval needed</span>
      <h3>Change request on {p.cell_id}</h3>
      <div className="mo">{p.managed_object}</div>
      <div className="change">
        <span className="attr">{p.attribute}</span>
        <span className="v old" aria-label="current value">
          {String(p.current_value)}
        </span>
        <span className="arrow" aria-hidden="true">
          →
        </span>
        <span className="v new" aria-label="proposed value">
          {String(p.proposed_value)}
        </span>
      </div>
      <div className="reason">
        <b>Agent's reason.</b> {p.reason}
      </div>
      <ul className="checks" aria-label="Guardrail checks">
        {p.checks.map((c) => (
          <li key={c.name} className="check">
            <span className={`badge ${c.status}`}>{BADGES[c.status]}</span>
            <div>
              <b>{c.name}</b> <span className="detail">{c.detail}</span>
            </div>
          </li>
        ))}
      </ul>

      <details className="expander" open>
        <summary>
          <Diff size={16} aria-hidden="true" /> Configuration diff
        </summary>
        <CodeBlock code={p.diff} language="diff" />
      </details>

      <label className="field">
        Comment (optional)
        <input
          type="text"
          value={comment}
          maxLength={1000}
          placeholder="e.g. CR-4471, checked with RF planning"
          onChange={(e) => setComment(e.target.value)}
          disabled={busy}
        />
      </label>
      <div className="decision">
        <button type="button" className="btn primary" disabled={busy} onClick={() => onDecide(true, comment)}>
          <CircleCheck size={18} aria-hidden="true" /> Approve and apply
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => onDecide(false, comment)}>
          <CircleX size={18} aria-hidden="true" /> Reject
        </button>
      </div>
    </section>
  )
}
