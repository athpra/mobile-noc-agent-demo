import type { AppState } from '../types.ts'

function Antenna() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 12v9" />
      <path d="M8.5 21h7" />
      <circle cx="12" cy="10" r="1.6" />
      <path d="M8.2 6.2a5.4 5.4 0 0 0 0 7.6" />
      <path d="M15.8 6.2a5.4 5.4 0 0 1 0 7.6" />
      <path d="M5.4 3.4a9.4 9.4 0 0 0 0 13.2" />
      <path d="M18.6 3.4a9.4 9.4 0 0 1 0 13.2" />
    </svg>
  )
}

export function Header({ header }: { header: AppState['header'] }) {
  return (
    <header className="hero">
      <div className="brand">
        <div className="logo">
          <Antenna />
        </div>
        <div>
          <h1>Mobile NOC Agent</h1>
          <div className="sub">Agentic RAN troubleshooting · evidence from FM/PM/CM · every change approved by an engineer</div>
        </div>
      </div>
      <div className="pills">
        <span className="pill">
          <span className={`dot${header.live ? '' : ' off'}`} title={header.live ? 'Model connected' : 'Model not connected'} />
          <span className="k">Network time</span> {header.network_time} · {header.date}
        </span>
        <span className="pill">
          <span className="k">Model</span> <code>{header.model ?? 'not set'}</code>
        </span>
        <span className="pill">
          <span className="k">Sandbox</span> <code>{header.sandbox}</code>
        </span>
        <span className="pill">
          <span className="k">RAN</span> 5G SA · n78
        </span>
      </div>
    </header>
  )
}
