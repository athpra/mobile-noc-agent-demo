import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, errorMessage } from '../api.ts'
import type { AppState, Step } from '../types.ts'

const SESSION_KEY = 'noc.session'
const PRESENTER_KEY = 'noc.presenter'
// If a proxy holds the event stream back, the end of a run is still noticed.
const RUN_POLL_MS = 4000

/** A run in progress, as the "Agent working" box shows it. */
export interface LiveRun {
  question: string | null
  labels: string[]
  steps: Step[] | null
}

interface Follower {
  close: () => void
}

/**
 * One browser tab's session with the server: the page state, the run being
 * followed, and the actions the page can take. The session key lives in
 * sessionStorage, so a reload keeps the scenario and a new tab starts fresh.
 */
export function useNocSession() {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [state, setState] = useState<AppState | null>(null)
  const [live, setLive] = useState<LiveRun | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Bumped on every state refresh, so panels that load their own data reload too.
  const [version, setVersion] = useState(0)
  const [presenter, setPresenterFlag] = useState(() => sessionStorage.getItem(PRESENTER_KEY) === '1')

  const presenterRef = useRef(presenter)
  const follower = useRef<Follower | null>(null)

  const show = useCallback((next: AppState) => {
    setState(next)
    setVersion((v) => v + 1)
  }, [])

  const startSession = useCallback(async () => {
    const { session_id } = await api.createSession()
    sessionStorage.setItem(SESSION_KEY, session_id)
    setSessionId(session_id)
    show(await api.state(session_id, presenterRef.current))
    return session_id
  }, [show])

  /** Reload the page state; a session the server no longer knows starts over. */
  const refresh = useCallback(
    async (id: string) => {
      try {
        show(await api.state(id, presenterRef.current))
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          await startSession()
          setProblem('The server restarted, so a new scenario was started.')
        } else {
          throw err
        }
      }
    },
    [show, startSession],
  )

  /** Follow the session's current run until it is done, then reload the state. */
  const follow = useCallback(
    (id: string, initial: LiveRun) => {
      follower.current?.close()
      setLive(initial)

      let finished = false
      const source = new EventSource(api.eventsUrl(id))
      const stop = () => {
        finished = true
        source.close()
        window.clearInterval(poll)
      }
      const finish = async () => {
        if (finished) return
        stop()
        try {
          const next = await api.state(id, presenterRef.current)
          show(next)
        } catch (err) {
          setProblem(errorMessage(err))
        }
        setLive(null)
      }
      const data = (event: Event) => JSON.parse((event as MessageEvent<string>).data) as unknown

      source.addEventListener('step', (event) => {
        const { label } = data(event) as { label: string }
        setLive((run) => run && { ...run, labels: [...run.labels, label] })
      })
      source.addEventListener('progress', (event) => {
        const { steps } = data(event) as { steps: Step[] }
        setLive((run) => run && { ...run, steps })
      })
      source.addEventListener('done', () => void finish())
      const poll = window.setInterval(() => {
        api
          .state(id, presenterRef.current)
          .then((next) => {
            if (!next.run.active) void finish()
          })
          .catch(() => undefined)
      }, RUN_POLL_MS)

      follower.current = { close: stop }
    },
    [show],
  )

  // Start or resume the session once.
  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      const stored = sessionStorage.getItem(SESSION_KEY)
      if (stored) {
        try {
          const resumed = await api.state(stored, presenterRef.current)
          if (cancelled) return
          setSessionId(stored)
          show(resumed)
          if (resumed.run.active) follow(stored, { question: resumed.run.question, labels: [], steps: resumed.steps })
          return
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err
        }
      }
      if (!cancelled) await startSession()
    }
    boot().catch((err: unknown) => setProblem(errorMessage(err)))
    return () => {
      cancelled = true
      follower.current?.close()
    }
  }, [follow, show, startSession])

  const ask = useCallback(
    async (question: string) => {
      const text = question.trim()
      if (!sessionId || !text || live) return
      const run: LiveRun = { question: text, labels: [], steps: null }
      setProblem(null)
      setLive(run)
      try {
        await api.ask(sessionId, text)
      } catch (err) {
        setLive(null)
        setProblem(errorMessage(err))
        return
      }
      follow(sessionId, run)
    },
    [sessionId, live, follow],
  )

  const decide = useCallback(
    async (approved: boolean, comment: string) => {
      if (!sessionId || live) return
      const run: LiveRun = { question: null, labels: [], steps: null }
      setProblem(null)
      setLive(run)
      try {
        await api.decide(sessionId, approved, comment)
      } catch (err) {
        setLive(null)
        setProblem(errorMessage(err))
        return
      }
      follow(sessionId, run)
    },
    [sessionId, live, follow],
  )

  /** Reset scenario: a fresh session with a new synthetic network and agent thread. */
  const reset = useCallback(async () => {
    if (live) return
    follower.current?.close()
    setProblem(null)
    try {
      if (sessionId) await api.deleteSession(sessionId).catch(() => undefined)
      await startSession()
    } catch (err) {
      setProblem(errorMessage(err))
    }
  }, [sessionId, live, startSession])

  const setPresenter = useCallback(
    (on: boolean) => {
      presenterRef.current = on
      setPresenterFlag(on)
      sessionStorage.setItem(PRESENTER_KEY, on ? '1' : '0')
      if (sessionId && !live) refresh(sessionId).catch((err: unknown) => setProblem(errorMessage(err)))
    },
    [sessionId, live, refresh],
  )

  return { sessionId, state, live, problem, version, presenter, ask, decide, reset, setPresenter }
}
