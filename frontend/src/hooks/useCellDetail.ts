import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import type { CellDetail } from '../types.ts'

/**
 * KPIs and change markers for the selected cell. While another cell (or a
 * newer state) loads, the previous detail stays on screen, marked `loading`.
 */
export function useCellDetail(sessionId: string | null, cell: string | null, presenter: boolean, version: number) {
  const key = sessionId && cell ? `${sessionId}|${cell}|${presenter}|${version}` : null
  const [loaded, setLoaded] = useState<{ key: string; detail: CellDetail } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    if (!key || !sessionId || !cell) return
    const controller = new AbortController()
    api
      .cell(sessionId, cell, presenter, controller.signal)
      .then((detail) => setLoaded({ key, detail }))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(key)
      })
    return () => controller.abort()
  }, [key, sessionId, cell, presenter])

  return { detail: loaded?.detail ?? null, loading: key !== null && loaded?.key !== key && failed !== key }
}
