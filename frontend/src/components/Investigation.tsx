import {
  Activity,
  ArrowLeftRight,
  BellRing,
  Brain,
  CircleExclamationPoint,
  FilePenLine,
  Headset,
  LoaderCircle,
  Network,
  RotateCcwClock,
  SendHorizontal,
  SlidersHorizontal,
  SquareTerminal,
  TriangleExclamationPoint,
  Unlink,
  User,
  Waypoints,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { LiveRun } from '../hooks/useNocSession.ts'
import type { AppState, Resolution, Step, ToolCallView, TranscriptItem } from '../types.ts'
import { ApprovalCard } from './ApprovalCard.tsx'
import { CodeBlock, EmptyState, Markdown, Notice, SectionTitle } from './ui.tsx'

const TOOL_ICONS: Record<string, LucideIcon> = {
  get_network_summary: Network,
  get_alarms: BellRing,
  get_kpis: Activity,
  get_ho_relations: ArrowLeftRight,
  get_neighbors: Waypoints,
  get_cell_config: SlidersHorizontal,
  get_cm_changes: RotateCcwClock,
  run_python: SquareTerminal,
  propose_cm_change: FilePenLine,
}

interface Props {
  state: AppState
  live: LiveRun | null
  onAsk: (question: string) => void
  onDecide: (approved: boolean, comment: string) => void
}

/** Left column: progress, the conversation, the approval card and the input. */
export function Investigation({ state, live, onAsk, onDecide }: Props) {
  const running = live !== null
  const steps = live?.steps ?? state.steps
  const live_ = state.header.live
  const inputDisabled = !live_ || state.approval !== null || running
  const placeholder = state.approval
    ? 'Approve or reject the change first'
    : state.resolved
      ? 'Ask a follow-up question'
      : 'Ask the NOC agent'

  return (
    <section className="investigation" aria-label="Investigation">
      <SectionTitle title="Investigation" note={`thread ${state.thread_id}`} />
      <ProgressSteps steps={steps} />
      {state.setup_error && (
        <Notice tone="warning" icon={<Unlink size={18} aria-hidden="true" />}>
          Model endpoint not ready. {state.setup_error}
        </Notice>
      )}

      {state.transcript.length === 0 && !running && (
        <EmptyState title="Ask the agent about the network">
          Pick a question on the left or type one below. The agent gathers evidence, analyses it in a sandbox and
          proposes a fix for you to approve.
        </EmptyState>
      )}
      <Transcript items={state.transcript} />

      {state.last_error && !running && (
        <Notice tone="error" icon={<CircleExclamationPoint size={18} aria-hidden="true" />}>
          {state.last_error}
        </Notice>
      )}

      {state.approval && (
        <ApprovalCard
          key={`${state.approval.cell_id}-${state.approval.attribute}-${state.approval.proposed_value}-${state.approval.network_time}`}
          approval={state.approval}
          busy={running}
          onDecide={onDecide}
        />
      )}
      {state.resolution && !running && <ResolutionCard resolution={state.resolution} />}

      {live && <RunStatus run={live} />}

      <ChatInput disabled={inputDisabled} placeholder={placeholder} onSubmit={onAsk} />
    </section>
  )
}

export function ProgressSteps({ steps }: { steps: Step[] }) {
  return (
    <ol className="steps" aria-label="Investigation progress">
      {steps.map(([label, stepState], i) => (
        <li key={`${i}-${label}`} className={`step ${stepState}`} aria-current={stepState === 'active' ? 'step' : undefined}>
          <div className="n">Step {i + 1}</div>
          <div className="l" title={label}>
            {label}
          </div>
          <div className="bar" />
          <span className="sr-only">({stepState === 'todo' ? 'to do' : stepState})</span>
        </li>
      ))}
    </ol>
  )
}

function Message({ role, children }: { role: 'user' | 'assistant'; children: ReactNode }) {
  const Icon = role === 'user' ? User : Headset
  return (
    <div className={`message ${role}`}>
      <div className="avatar" aria-hidden="true">
        <Icon size={18} />
      </div>
      <div className="message-body">
        <span className="sr-only">{role === 'user' ? 'You:' : 'Agent:'}</span>
        {children}
      </div>
    </div>
  )
}

function Transcript({ items }: { items: TranscriptItem[] }) {
  return (
    <div className="transcript">
      {items.map((item, i) => {
        if (item.kind === 'user') {
          return (
            <Message key={i} role="user">
              <Markdown text={item.text} />
            </Message>
          )
        }
        if (item.kind === 'empty_answer') {
          return (
            <Message key={i} role="assistant">
              <Notice tone="warning" icon={<TriangleExclamationPoint size={18} aria-hidden="true" />}>
                {item.why}
              </Notice>
              {item.reasoning && (
                <details className="expander">
                  <summary>
                    <Brain size={16} aria-hidden="true" /> Model reasoning
                  </summary>
                  <pre className="plain">{item.reasoning}</pre>
                </details>
              )}
            </Message>
          )
        }
        return (
          <Message key={i} role="assistant">
            {item.text && <Markdown text={item.text} />}
            {item.tool_calls.map((tc, j) => (
              <ToolCall key={tc.id ?? j} call={tc} />
            ))}
          </Message>
        )
      })}
    </div>
  )
}

function ToolCall({ call }: { call: ToolCallView }) {
  const Icon = TOOL_ICONS[call.name] ?? Wrench
  return (
    <details className="expander tool-call">
      <summary>
        <Icon size={16} aria-hidden="true" />
        <span className="mono">{call.label}</span>
      </summary>
      <div className="expander-body">
        {call.name === 'run_python' && (
          <>
            <p className="caption">
              Sandbox: {call.sandbox} · datasets: {call.datasets?.join(', ') || 'none'}
            </p>
            <CodeBlock code={call.code ?? ''} language="python" />
          </>
        )}
        {call.result === null ? (
          <p className="caption">Waiting for the engineer's decision.</p>
        ) : call.result_format === 'code' ? (
          <CodeBlock code={call.result} />
        ) : (
          <Markdown text={call.result} />
        )}
      </div>
    </details>
  )
}

function RunStatus({ run }: { run: LiveRun }) {
  return (
    <>
      {run.question && (
        <Message role="user">
          <Markdown text={run.question} />
        </Message>
      )}
      <div className="run-status" role="status" aria-live="polite">
        <div className="run-title">
          <LoaderCircle size={18} className="spin" aria-hidden="true" /> Agent working
        </div>
        <ul>
          {run.labels.map((label, i) => (
            <li key={i}>
              <Markdown text={label} inline />
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

function ResolutionCard({ resolution }: { resolution: Resolution }) {
  return (
    <section className="resolved" aria-label="Incident resolved">
      <span className="tag">✓ Incident resolved</span>
      <div className="what">{resolution.change}</div>
      <div className="who">{resolution.approval}</div>
      {resolution.effect && <div className="effect">{resolution.effect}</div>}
      <div className="next">Ask a follow-up (suggestions in the sidebar), or reset the scenario to run the demo again.</div>
    </section>
  )
}

function ChatInput({ disabled, placeholder, onSubmit }: { disabled: boolean; placeholder: string; onSubmit: (q: string) => void }) {
  const [text, setText] = useState('')
  const send = () => {
    const q = text.trim()
    if (!q || disabled) return
    onSubmit(q)
    setText('')
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }
  return (
    <form
      className="chat-input"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        send()
      }}
    >
      <textarea
        rows={1}
        value={text}
        maxLength={4000}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="icon-button send" disabled={disabled || !text.trim()} aria-label="Send">
        <SendHorizontal size={18} />
      </button>
    </form>
  )
}
