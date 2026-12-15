import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { errorMessage } from './errors'
import { loadErrorText, settleQuery } from './busy'

/** Carrega dados de forma simples, com recarga manual e mensagem de erro.
 *  Falha de rede, exceção ou consulta presa (tempo limite, LOAD_TIMEOUT_MS) viram `error`; os últimos dados
 *  carregados continuam em `data`, para a tela mostrar o erro sem fingir que a lista está vazia.
 *  Só a resposta mais recente vale: uma recarga antiga que termina depois de outra (ou depois de uma
 *  alteração local feita com setData) é descartada, para não voltar a tela a um estado anterior. */
export function useData<T>(loader: () => PromiseLike<{ data: unknown; error: unknown }>, deps: unknown[]) {
  const [data, setDataState] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const ref = useRef(loader)
  ref.current = loader
  const seq = useRef(0)
  const latest = useRef<Promise<void> | null>(null)
  // A promessa só resolve com os dados mais novos na tela: se outra carga começou depois desta
  // (ex.: evento em tempo real), espera aquela em vez de resolver cedo com o estado antigo.
  const reload = useCallback((): Promise<void> => {
    const mine = ++seq.current
    const self: { p?: Promise<void> } = {}
    self.p = (async () => {
      const r = await settleQuery(() => ref.current())
      if (mine !== seq.current) { const l = latest.current; if (l && l !== self.p) await l; return }
      if (r.error) setError(loadErrorText(errorMessage(r.error))); else { setError(null); setDataState(r.data as T) }
      setLoading(false)
    })()
    latest.current = self.p
    return self.p
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  const setData = useCallback((v: SetStateAction<T | null>) => { seq.current++; setDataState(v) }, [])
  useEffect(() => { setLoading(true); reload() }, [reload])
  return { data, error, loading, reload, setData }
}
