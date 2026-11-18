import { CircleExclamationPoint, LoaderCircle, PanelLeftOpen } from 'lucide-react'
import { useState } from 'react'
import { Header } from './components/Header.tsx'
import { Investigation } from './components/Investigation.tsx'
import { MetricRow } from './components/MetricRow.tsx'
import { SidePanels } from './components/SidePanels.tsx'
import { Sidebar } from './components/Sidebar.tsx'
import { Notice } from './components/ui.tsx'
import { useCellDetail } from './hooks/useCellDetail.ts'
import { useNocSession } from './hooks/useNocSession.ts'

/**
 * Mobile NOC Agent console. Top: network health at a glance. Left: the
 * investigation, with a progress strip, every tool call the agent made, and
 * the approval card when it proposes a change. Right: a clickable sector map
 * coloured by handover success, the selected cell's KPI trend, alarms, the
 * audit log and (in presenter mode) the answer.
 */
export default function App() {
  const noc = useNocSession()
  const { state, sessionId, live, presenter } = noc
  // The cell picked on the map or in the list, per session: a reset starts again on the serving cell.
  const [picked, setPicked] = useState<{ session: string; cell: string } | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)

  const cell = (picked && picked.session === sessionId ? picked.cell : null) ?? state?.network.default_cell ?? null
  const selectCell = (id: string) => sessionId && setPicked({ session: sessionId, cell: id })
  const { detail, loading } = useCellDetail(sessionId, cell, presenter, noc.version)

  if (!state || !sessionId || !cell) {
    return (
      <div className="splash">
        {noc.problem ? (
          <Notice tone="error" icon={<CircleExclamationPoint size={18} aria-hidden="true" />}>
            {noc.problem}
          </Notice>
        ) : (
          <p>
            <LoaderCircle size={18} className="spin" aria-hidden="true" /> Connecting to the NOC agent…
          </p>
        )}
      </div>
    )
  }

  const running = live !== null
  const canAsk = state.header.live && state.approval === null && !running

  return (
    <div className={`app${sidebarOpen ? '' : ' sidebar-closed'}`}>
      {sidebarOpen && (
        <Sidebar
          state={state}
          presenter={presenter}
          canAsk={canAsk}
          running={running}
          onPresenter={noc.setPresenter}
          onReset={() => void noc.reset()}
          onAsk={(q) => void noc.ask(q)}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}
      <main className="main">
        {!sidebarOpen && (
          <button type="button" className="icon-button expand" onClick={() => setSidebarOpen(true)} aria-label="Show sidebar">
            <PanelLeftOpen size={18} />
          </button>
        )}
        <Header header={state.header} />
        {noc.problem && (
          <Notice tone="error" icon={<CircleExclamationPoint size={18} aria-hidden="true" />}>
            {noc.problem}
          </Notice>
        )}
        <MetricRow metrics={state.metrics} />
        <div className="columns">
          <Investigation state={state} live={live} onAsk={(q) => void noc.ask(q)} onDecide={(ok, c) => void noc.decide(ok, c)} />
          <SidePanels
            sessionId={sessionId}
            state={state}
            presenter={presenter}
            cell={cell}
            detail={detail}
            detailLoading={loading}
            onSelectCell={selectCell}
          />
        </div>
      </main>
    </div>
  )
}
