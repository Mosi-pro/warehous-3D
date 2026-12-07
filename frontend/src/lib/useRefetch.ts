import { useCallback, useEffect, useRef, useState } from 'react'
import { useLive } from '../store/live'

/** Lädt Daten per REST und lädt automatisch nach, wenn passende Live-Ereignisse eintreffen. */
export function useLiveQuery<T>(fetcher: () => Promise<T>, kinds: string[], deps: unknown[] = [], intervalMs = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const key = useLive((s) => kinds.reduce((a, k) => a + (s.rev[k] ?? 0), 0))
  const fetchRef = useRef(fetcher)
  fetchRef.current = fetcher

  const reload = useCallback(async () => {
    try {
      const d = await fetchRef.current()
      setData(d)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const t = window.setTimeout(reload, key === 0 ? 0 : 150) // kurze Entprellung bei Ereignis-Bursts
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload, ...deps])

  useEffect(() => {
    if (!intervalMs) return
    const i = window.setInterval(reload, intervalMs)
    return () => window.clearInterval(i)
  }, [intervalMs, reload])

  return { data, error, loading, reload }
}
