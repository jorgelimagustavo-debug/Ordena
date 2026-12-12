// "Pausar a loja agora" e "Esgotado hoje": leitura dos campos do servidor (migração 0033).
// A regra que vale é a do servidor (place_order recusa); aqui só se mostra o estado com clareza.

/** O PostgREST devolve a pausa sem prazo como "infinity". */
const INFINITE = /^\+?infinity$/i

function untilMs(v: string | null | undefined): number | null {
  if (!v) return null
  if (INFINITE.test(v)) return Number.POSITIVE_INFINITY
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

/** Ativo enquanto agora < fim (mesma regra do banco). */
export function isActiveUntil(v: string | null | undefined, now = Date.now()): boolean {
  const t = untilMs(v)
  return t !== null && t > now
}

export const isPaused = isActiveUntil
export const isSoldOutToday = isActiveUntil

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

/** "até 14:30" ou "até você retomar"; null quando não está pausada. */
export function pauseUntilLabel(v: string | null | undefined, now = Date.now()): string | null {
  if (!isActiveUntil(v, now)) return null
  const t = untilMs(v)!
  return t === Number.POSITIVE_INFINITY ? 'até você retomar' : `até ${hhmm(t)}`
}

/** Aviso da vitrine para o cliente (sem inventar previsão quando a pausa não tem prazo). */
export function storePausedNote(pausedUntil: string | null | undefined): string {
  const t = untilMs(pausedUntil)
  return t && t !== Number.POSITIVE_INFINITY
    ? `A loja pausou os pedidos por alguns instantes e volta a receber às ${hhmm(t)}.`
    : 'A loja pausou os pedidos por alguns instantes.'
}

/** Opções do painel: minutos (null = até retomar). */
export const PAUSE_OPTIONS: { minutes: number | null; label: string }[] = [
  { minutes: 15, label: '15 minutos' },
  { minutes: 30, label: '30 minutos' },
  { minutes: 60, label: '1 hora' },
  { minutes: null, label: 'Até eu retomar' },
]
