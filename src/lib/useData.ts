import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { errorMessage } from './errors'

/** Carrega dados de forma simples, com recarga manual e mensagem de erro.
 *  Só a resposta mais recente vale: uma recarga antiga que termina depois de outra (ou depois de uma
 *  alteração local feita com setData) é descartada, para não voltar a tela a um estado anterior. */
export function useData<T>(loader: () => PromiseLike<{ data: unknown; error: unknown }>, deps: unknown[]) {
  const [data, setDataState] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const ref = useRef(loader)
  ref.current = loader
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++seq.current
    const r = await ref.current()
    if (mine !== seq.current) return
    if (r.error) setError(errorMessage(r.error)); else { setError(null); setDataState(r.data as T) }
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  const setData = useCallback((v: SetStateAction<T | null>) => { seq.current++; setDataState(v) }, [])
  useEffect(() => { setLoading(true); reload() }, [reload])
  return { data, error, loading, reload, setData }
}
