// Ações concorrentes (A2/A4 da auditoria): uma ação por vez na tela, com tempo limite seguro.
// Lógica pura, sem React, para ser testada no Vitest; o hook useBusy (useBusy.ts) só a liga ao estado da tela.

export const BUSY_TIMEOUT_MS = 30_000

export interface BusyGate {
  /** Chave da ação em andamento (ex.: `${pedido}:confirmed`) ou null. */
  current(): string | null
  /** Executa `fn` se nenhuma outra ação estiver em andamento; senão devolve `undefined` sem executar.
   *  A trava é liberada ao terminar (com sucesso ou erro) ou, no máximo, depois de `timeoutMs`,
   *  para um pedido de rede preso não deixar os botões travados para sempre. */
  run<T>(key: string, fn: () => PromiseLike<T> | T): Promise<T | undefined>
}

export function createBusyGate(opts: {
  onChange: (key: string | null) => void
  onTimeout?: (key: string) => void
  timeoutMs?: number
}): BusyGate {
  let cur: string | null = null
  let token = 0
  const set = (k: string | null) => { cur = k; opts.onChange(k) }
  return {
    current: () => cur,
    async run(key, fn) {
      if (cur !== null) return undefined
      const mine = ++token
      set(key)
      const timer = setTimeout(() => {
        if (token === mine && cur === key) { token++; set(null); opts.onTimeout?.(key) }
      }, opts.timeoutMs ?? BUSY_TIMEOUT_MS)
      try {
        return await fn()
      } finally {
        clearTimeout(timer)
        // só libera se ainda for a mesma execução (após o tempo limite outra ação pode ter começado)
        if (token === mine) set(null)
      }
    },
  }
}

export const LOAD_TIMEOUT_MS = 20_000
export const LOAD_TIMEOUT_MESSAGE = 'A consulta demorou demais para responder.'

/** Resultado de uma consulta no formato do supabase-js. Exceções e demora viram `error`, nunca uma lista vazia. */
export async function settleQuery<R extends { data: unknown; error: unknown }>(
  query: () => PromiseLike<R>,
  opts: { timeoutMs?: number; onTimeout?: () => void } = {},
): Promise<{ data: unknown; error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<{ data: null; error: { message: string; code: string } }>((resolve) => {
    timer = setTimeout(() => { opts.onTimeout?.(); resolve({ data: null, error: { message: LOAD_TIMEOUT_MESSAGE, code: 'timeout' } }) },
      opts.timeoutMs ?? LOAD_TIMEOUT_MS)
  })
  try {
    return await Promise.race([Promise.resolve().then(query), late])
  } catch (e) {
    return { data: null, error: { message: e instanceof Error && e.message ? e.message : 'Falha de rede.', code: 'network' } }
  } finally {
    clearTimeout(timer)
  }
}

/** Mensagem curta para falha de carga: queda de rede vira um texto em português, sem "TypeError: Failed to fetch". */
export function loadErrorText(message: string): string {
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(message)) return 'Sem conexão com o servidor.'
  return message
}
