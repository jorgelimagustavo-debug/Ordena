// Alerta de pedido novo no painel: quais pedidos já foram abertos neste aparelho e o som do aviso.
// Tudo local (navegador): não grava nada no banco nem muda impressão ou WhatsApp.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SEEN = 300
const seenKey = (tenantId: string) => `ordena:pedidos-vistos:${tenantId}`
const soundKey = 'ordena:alerta-som'
/** Intervalo entre repetições do aviso enquanto houver pedido novo sem abrir. */
export const REPEAT_MS = 20000

/** Ids já abertos (mais recentes por último), saneados e limitados. */
export function cleanSeen(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const ids = [...new Set(v.filter((x): x is string => typeof x === 'string' && UUID.test(x)))]
  return ids.slice(-MAX_SEEN)
}

export function loadSeen(tenantId: string): string[] {
  try { return cleanSeen(JSON.parse(localStorage.getItem(seenKey(tenantId)) ?? '[]')) } catch { return [] }
}

/** Marca pedidos como vistos e devolve a lista atualizada. */
export function markSeen(tenantId: string, ids: string[]): string[] {
  const cur = loadSeen(tenantId)
  const next = cleanSeen([...cur.filter((x) => !ids.includes(x)), ...ids])
  try { localStorage.setItem(seenKey(tenantId), JSON.stringify(next)) } catch { /* armazenamento indisponível */ }
  return next
}

/** Preferência deste aparelho: som do alerta ligado (padrão) ou desligado. */
export function soundEnabled(): boolean {
  try { return localStorage.getItem(soundKey) !== 'off' } catch { return true }
}
export function setSoundEnabled(on: boolean) {
  try { if (on) localStorage.removeItem(soundKey); else localStorage.setItem(soundKey, 'off') } catch { /* indisponível */ }
}

type Ctx = AudioContext
let ctx: Ctx | null = null

function getCtx(): Ctx | null {
  if (ctx) return ctx
  const C = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!C) return null
  try { ctx = new C() } catch { ctx = null }
  return ctx
}

/** O navegador só libera som depois de um gesto (clique/toque/tecla). */
export function soundUnlocked(): boolean {
  return ctx?.state === 'running'
}

/** Chamar dentro de um gesto do usuário para liberar o som. */
export async function unlockSound(): Promise<boolean> {
  const c = getCtx()
  if (!c) return false
  try { if (c.state !== 'running') await c.resume() } catch { /* bloqueado */ }
  return c.state === 'running'
}

/** Dois toques curtos e audíveis (sem arquivo externo). Não faz nada se o som estiver bloqueado. */
export function playAlert(): boolean {
  const c = ctx
  const played = !!c && c.state === 'running'
  window.dispatchEvent(new CustomEvent('ordena:alert-sound', { detail: { played } }))
  if (!c || !played) return false
  const t0 = c.currentTime + 0.02
  for (const [i, freq] of [[0, 880], [1, 1175]] as const) {
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    const s = t0 + i * 0.22
    gain.gain.setValueAtTime(0.0001, s)
    gain.gain.exponentialRampToValueAtTime(0.35, s + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, s + 0.18)
    osc.connect(gain).connect(c.destination)
    osc.start(s)
    osc.stop(s + 0.2)
  }
  return true
}
