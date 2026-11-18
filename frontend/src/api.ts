import type { AppState, CellDetail } from './types.ts'

// Relative to the page, so the app also works behind a path prefix.
const base = () => new URL('api/', document.baseURI)
const url = (path: string) => new URL(path, base()).toString()

/** A non-2xx response; `message` is the server's explanation. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(url(path), { ...init, headers })
  if (!res.ok) {
    let message = res.statusText || `HTTP ${res.status}`
    try {
      const body: unknown = await res.json()
      if (body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string') {
        message = body.detail
      }
    } catch {
      // not JSON: keep the status text
    }
    throw new ApiError(res.status, message)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const session = (id: string) => `sessions/${encodeURIComponent(id)}`

export const api = {
  createSession: () => request<{ session_id: string }>('sessions', { method: 'POST' }),

  deleteSession: (id: string) => request<void>(session(id), { method: 'DELETE' }),

  state: (id: string, presenter: boolean) =>
    request<AppState>(`${session(id)}/state?presenter=${presenter}`),

  cell: (id: string, cell: string, presenter: boolean, signal?: AbortSignal) =>
    request<CellDetail>(`${session(id)}/cells/${encodeURIComponent(cell)}?presenter=${presenter}`, { signal }),

  ask: (id: string, question: string) =>
    request<{ run_id: string }>(`${session(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  decide: (id: string, approved: boolean, comment: string) =>
    request<{ run_id: string }>(`${session(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ approved, comment }),
    }),

  eventsUrl: (id: string) => url(`${session(id)}/events`),

  auditUrl: (id: string) => url(`${session(id)}/audit.jsonl`),
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof TypeError) return 'Cannot reach the server. Check that the Application is running.'
  return err instanceof Error ? err.message : String(err)
}
