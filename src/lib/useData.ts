import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from './errors'

/** Carrega dados de forma simples, com recarga manual e mensagem de erro. */
export function useData<T>(loader: () => PromiseLike<{ data: unknown; error: unknown }>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const ref = useRef(loader)
  ref.current = loader
  const reload = useCallback(async () => {
    const r = await ref.current()
    if (r.error) setError(errorMessage(r.error)); else { setError(null); setData(r.data as T) }
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { setLoading(true); reload() }, [reload])
  return { data, error, loading, reload, setData }
}
