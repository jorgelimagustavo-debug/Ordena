import { useCallback, useEffect, useRef, useState } from 'react'
import { BUSY_TIMEOUT_MS, createBusyGate, type BusyGate } from './busy'

/** Uma ação por vez na tela (gravar, despachar, imprimir…), com tempo limite seguro.
 *  - `run(key, fn)`: executa se nada estiver em andamento; senão devolve `undefined` sem executar;
 *  - `busy`: chave em andamento, para `loading` no botão certo (`busy === key`);
 *  - `blocked(key?)`: outra ação está em andamento, então este botão fica desativado em vez de perder o clique.
 *  A trava fica fora do estado do React, então dois cliques no mesmo quadro não passam juntos.
 *  Se a ação passar do tempo limite, os botões voltam e `onTimeout` avisa (o resultado tardio é ignorado). */
export function useBusy(opts: { timeoutMs?: number; onTimeout?: (key: string) => void } = {}) {
  const [busy, setBusy] = useState<string | null>(null)
  const onTimeout = useRef(opts.onTimeout)
  useEffect(() => { onTimeout.current = opts.onTimeout })
  const gate = useRef<BusyGate | null>(null)
  gate.current ??= createBusyGate({ onChange: setBusy, timeoutMs: opts.timeoutMs ?? BUSY_TIMEOUT_MS, onTimeout: (k) => onTimeout.current?.(k) })
  const run = useCallback(<T,>(key: string, fn: () => PromiseLike<T> | T) => gate.current!.run(key, fn), [])
  const blocked = useCallback((key?: string) => busy !== null && busy !== key, [busy])
  return { busy, run, blocked }
}
