// Shapes of the JSON the Python server (app.py, src/ui/views.py) returns.
// Field names follow the API (snake_case), so there is no mapping layer.

export type StepState = 'todo' | 'done' | 'active' | 'stopped'
export type Step = [label: string, state: StepState]

export interface Metric {
  label: string
  value: string
  help?: string
}

export interface ToolCallView {
  id: string | null
  name: string
  label: string
  code: string | null
  datasets: string[] | null
  sandbox: string | null
  /** null while the call is still waiting (the paused propose_cm_change). */
  result: string | null
  result_format: 'code' | 'markdown'
}

export type TranscriptItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; tool_calls: ToolCallView[] }
  | { kind: 'empty_answer'; why: string; reasoning: string | null }

export interface GuardrailCheck {
  name: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface Approval {
  kind: 'cm_change'
  cell_id: string
  managed_object: string
  attribute: string
  current_value: string | number | null
  proposed_value: string | number
  reason: string
  checks: GuardrailCheck[]
  diff: string
  network_time: string
}

export interface Resolution {
  change: string
  approval: string
  effect: string
}

export type CellStatus = 'Healthy' | 'Degraded' | 'Critical' | 'No data'

export interface CellHealth {
  cell_id: string
  site_id: string
  kind: 'macro' | 'small'
  x: number
  y: number
  azimuth: number
  pci: number
  ho_sr_pct: number | null
  drop_rate_pct: number | null
  prb_util_dl_pct: number | null
  status: CellStatus
}

export interface PciIssue {
  type: 'collision' | 'confusion'
  pci: number
  cells: string[]
}

/** PCI conflicts by the cell they are seen from. */
export type PciConflicts = Record<string, PciIssue[]>

export interface Alarm {
  alarm_id: string
  raised_at: string
  cleared_at: string | null
  severity: string
  managed_object: string
  specific_problem: string
  probable_cause: string
  state: 'ACTIVE' | 'CLEARED'
}

export interface AuditLine {
  time: string
  what: string
  args: string
}

export interface PresenterView {
  summary: string
  conflicts: (PciIssue & { seen_from: string })[]
  changes: Record<string, string>[]
}

export interface AppState {
  thread_id: string
  header: {
    network_time: string
    date: string
    model: string | null
    sandbox: string
    sandbox_isolated: boolean
    live: boolean
  }
  scenario: { title: string }
  setup_error: string | null
  last_error: string | null
  metrics: Metric[]
  transcript: TranscriptItem[]
  steps: Step[]
  approval: Approval | null
  resolved: boolean
  resolution: Resolution | null
  suggestions: string[]
  network: {
    cells: CellHealth[]
    conflicts: PciConflicts | null
    default_cell: string
    ho_target_pct: number
    ho_critical_pct: number
  }
  alarms: { items: Alarm[]; active: number }
  audit: { count: number; lines: AuditLine[] }
  presenter: PresenterView | null
  run: { active: boolean; question: string | null }
}

export interface KpiPoint {
  rop_start: string
  ho_sr_pct: number | null
  drop_rate_pct: number | null
  prb_util_dl_pct: number | null
}

export interface KpiTile {
  label: string
  value: string
  delta: string | null
  /** normal: up is good · inverse: up is bad · off: grey */
  delta_color: 'normal' | 'inverse' | 'off'
  trend: (number | null)[]
  chart: 'line' | 'area'
}

export interface ChangeEvent {
  time: string
  short: string
  label: string
}

export interface CellDetail {
  cell_id: string
  kpis: KpiPoint[]
  tiles: KpiTile[] | null
  latest_rop: string | null
  events: ChangeEvent[]
}
