// Alerta de pedido novo no painel: quais pedidos já foram abertos neste aparelho, o toque escolhido,
// quantas vezes ele toca e a proteção contra toque duplicado (mesmo pedido, recargas do tempo real, várias abas).
// Tudo local (navegador): não grava nada no banco nem muda impressão ou WhatsApp.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SEEN = 300
const seenKey = (tenantId: string) => `ordena:pedidos-vistos:${tenantId}`
const announcedKey = (tenantId: string) => `ordena:pedidos-anunciados:${tenantId}`
const lockKey = (tenantId: string) => `ordena:alerta-trava:${tenantId}`
/** Chave antiga (só liga/desliga): lida uma vez e migrada para a repetição "desligado". */
const legacySoundKey = 'ordena:alerta-som'
const toneKey = 'ordena:alerta-toque'
const repeatKey = 'ordena:alerta-repeticao'
const lastOnKey = 'ordena:alerta-repeticao-anterior'
const PREFS_EVENT = 'ordena:alerta-prefs'
/** Intervalo entre repetições do aviso. */
export const REPEAT_MS = 20000
/** Por quanto tempo um pedido continua "já anunciado" (evita tocar de novo ao recarregar a página). */
export const ANNOUNCED_TTL_MS = 12 * 60 * 60 * 1000
/** Trava entre abas: só uma aba decide e toca por vez. */
export const LOCK_MS = 1500

function ls(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}
function get(k: string): string | null { try { return ls()?.getItem(k) ?? null } catch { return null } }
function put(k: string, v: string | null) {
  try { const s = ls(); if (!s) return; if (v === null) s.removeItem(k); else s.setItem(k, v) } catch { /* armazenamento indisponível */ }
}

/** Ids já abertos (mais recentes por último), saneados e limitados. */
export function cleanSeen(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const ids = [...new Set(v.filter((x): x is string => typeof x === 'string' && UUID.test(x)))]
  return ids.slice(-MAX_SEEN)
}

export function loadSeen(tenantId: string): string[] {
  try { return cleanSeen(JSON.parse(get(seenKey(tenantId)) ?? '[]')) } catch { return [] }
}

/** Marca pedidos como vistos e devolve a lista atualizada. */
export function markSeen(tenantId: string, ids: string[]): string[] {
  const cur = loadSeen(tenantId)
  const next = cleanSeen([...cur.filter((x) => !ids.includes(x)), ...ids])
  put(seenKey(tenantId), JSON.stringify(next))
  return next
}

// ---------- Preferências deste aparelho: toque e repetição ----------

export const TONES = [
  { value: 'suave', label: 'Suave' },
  { value: 'cozinha', label: 'Cozinha (sino)' },
  { value: 'duplo', label: 'Duplo' },
  { value: 'urgente', label: 'Urgente' },
] as const
export type Tone = (typeof TONES)[number]['value']
export const REPEATS = [
  { value: 'off', label: 'Desligado' },
  { value: '1', label: 'Tocar 1 vez' },
  { value: '2', label: 'Tocar 2 vezes' },
  { value: '3', label: 'Tocar 3 vezes' },
  { value: 'until', label: 'Repetir até aceitar' },
] as const
export type Repeat = (typeof REPEATS)[number]['value']
export type SoundPrefs = { tone: Tone; repeat: Repeat }
/** Padrão = comportamento de antes: dois toques, repetindo enquanto o pedido não for aberto. */
export const DEFAULT_PREFS: SoundPrefs = { tone: 'duplo', repeat: 'until' }

const isTone = (v: unknown): v is Tone => TONES.some((t) => t.value === v)
const isRepeat = (v: unknown): v is Repeat => REPEATS.some((t) => t.value === v)

/** Lê as preferências; migra a chave antiga ('ordena:alerta-som' = 'off' → repetição "desligado") e a remove. */
export function loadSoundPrefs(): SoundPrefs {
  const legacy = get(legacySoundKey)
  let repeat = get(repeatKey)
  if (legacy !== null) {
    if (!isRepeat(repeat)) { repeat = legacy === 'off' ? 'off' : DEFAULT_PREFS.repeat; put(repeatKey, repeat) }
    put(legacySoundKey, null)
  }
  const tone = get(toneKey)
  return { tone: isTone(tone) ? tone : DEFAULT_PREFS.tone, repeat: isRepeat(repeat) ? repeat : DEFAULT_PREFS.repeat }
}

export function saveSoundPrefs(p: Partial<SoundPrefs>) {
  if (p.tone && isTone(p.tone)) put(toneKey, p.tone)
  if (p.repeat && isRepeat(p.repeat)) {
    put(repeatKey, p.repeat)
    if (p.repeat !== 'off') put(lastOnKey, p.repeat)
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PREFS_EVENT))
}

/** Avisa quando as preferências mudam nesta aba ou em outra (evento 'storage'). */
export function subscribeSoundPrefs(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === toneKey || e.key === repeatKey) cb() }
  window.addEventListener(PREFS_EVENT, cb); window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(PREFS_EVENT, cb); window.removeEventListener('storage', onStorage) }
}

/** Compatível com a versão anterior: som ligado = repetição diferente de "desligado". */
export function soundEnabled(): boolean {
  return loadSoundPrefs().repeat !== 'off'
}
/** Liga (volta à última repetição usada, ou "até aceitar") ou desliga. */
export function setSoundEnabled(on: boolean) {
  if (!on) { saveSoundPrefs({ repeat: 'off' }); return }
  const last = get(lastOnKey)
  saveSoundPrefs({ repeat: isRepeat(last) && last !== 'off' ? last : DEFAULT_PREFS.repeat })
}

// ---------- Proteção contra toque duplicado ----------

/** Por pedido: quantas vezes tocou de verdade (n) e quando foi a última tentativa (at). */
export type AnnounceLog = Record<string, { n: number; at: number }>

export function cleanLog(v: unknown, now: number): AnnounceLog {
  const out: AnnounceLog = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  const rows = Object.entries(v as Record<string, unknown>)
    .filter(([id, e]) => UUID.test(id) && !!e && typeof e === 'object'
      && Number.isFinite((e as { n: unknown }).n) && Number.isFinite((e as { at: unknown }).at))
    .map(([id, e]) => [id, { n: Math.max(0, Math.floor((e as { n: number }).n)), at: (e as { at: number }).at }] as const)
    .filter(([, e]) => now - e.at < ANNOUNCED_TTL_MS && e.at <= now + 60000)
    .sort((a, b) => a[1].at - b[1].at)
    .slice(-MAX_SEEN)
  for (const [id, e] of rows) out[id] = e
  return out
}

const maxPlays = (r: Repeat) => r === 'off' ? 0 : r === 'until' ? Infinity : Number(r)

/**
 * Decide se este instante toca o aviso. Regra:
 * - pedido que ainda não foi anunciado → toca na hora (1 toque por instante, mesmo com vários pedidos);
 * - pedido já anunciado só volta a tocar depois de REPEAT_MS e enquanto não atingir o limite escolhido;
 * - pedido que saiu da lista, recarga do tempo real ou troca de aba não tocam de novo;
 * - com o som bloqueado pelo navegador, a tentativa não conta: assim que o som for liberado, o pedido toca.
 * Função pura (testada): devolve o novo registro e se deve tocar.
 */
export function decideAlert(log: AnnounceLog, unseen: readonly string[], repeat: Repeat, now: number, unlocked: boolean): { ring: boolean; log: AnnounceLog; ids: string[] } {
  const max = maxPlays(repeat)
  if (!max || !unseen.length) return { ring: false, log, ids: [] }
  const ids = unseen.filter((id) => {
    const e = log[id]
    if (!e) return true
    if (e.n >= max) return false
    if (e.n === 0 && unlocked) return true // tentou com o som bloqueado: toca assim que for liberado
    return now - e.at >= REPEAT_MS
  })
  if (!ids.length) return { ring: false, log, ids }
  const next = { ...log }
  for (const id of ids) {
    const e = next[id]
    next[id] = { n: (e?.n ?? 0) + (unlocked ? 1 : 0), at: now }
  }
  return { ring: true, log: next, ids }
}

export function loadAnnounced(tenantId: string, now: number): AnnounceLog {
  try { return cleanLog(JSON.parse(get(announcedKey(tenantId)) ?? '{}'), now) } catch { return {} }
}
function saveAnnounced(tenantId: string, log: AnnounceLog) { put(announcedKey(tenantId), JSON.stringify(log)) }

/** Trava curta entre abas no localStorage. Sem armazenamento (ou erro), não trava: cada aba segue sozinha. */
export function tryLock(tenantId: string, tab: string, now: number): boolean {
  const s = ls()
  if (!s) return true
  try {
    const cur = JSON.parse(s.getItem(lockKey(tenantId)) ?? 'null') as { tab?: string; at?: number } | null
    if (cur && cur.tab !== tab && typeof cur.at === 'number' && now - cur.at < LOCK_MS && cur.at <= now + LOCK_MS) return false
    s.setItem(lockKey(tenantId), JSON.stringify({ tab, at: now }))
    const back = JSON.parse(s.getItem(lockKey(tenantId)) ?? 'null') as { tab?: string } | null
    return !back || back.tab === tab
  } catch { return true }
}

export const newTabId = () => Math.random().toString(36).slice(2) + Date.now().toString(36)

/**
 * Um passo do alerta para esta aba. Abas com som liberado usam o registro compartilhado (localStorage) sob a trava:
 * só uma toca cada pedido. Uma aba com som bloqueado usa um registro só dela (memória), não consome a vez das outras
 * e só emite o evento com played:false (o aviso visual continua).
 */
export function alertTick(opts: { tenantId: string; tab: string; unseen: readonly string[]; prefs: SoundPrefs; now: number; local: { log: AnnounceLog } }): boolean {
  const { tenantId, tab, unseen, prefs, now, local } = opts
  if (prefs.repeat === 'off' || !unseen.length) return false
  if (!soundUnlocked()) {
    // registro local: o compartilhado guarda quem já tocou de verdade
    const shared = loadAnnounced(tenantId, now)
    const base: AnnounceLog = { ...local.log }
    for (const [id, e] of Object.entries(shared)) if (e.n > 0) base[id] = e
    const d = decideAlert(base, unseen, prefs.repeat, now, false)
    local.log = d.log
    if (d.ring) playAlert(prefs.tone)
    return d.ring
  }
  if (!tryLock(tenantId, tab, now)) return false
  const d = decideAlert(loadAnnounced(tenantId, now), unseen, prefs.repeat, now, true)
  if (!d.ring) return false
  saveAnnounced(tenantId, d.log)
  return playAlert(prefs.tone)
}

// ---------- Som (Web Audio, sem arquivo externo) ----------

type Ctx = AudioContext
let ctx: Ctx | null = null

function getCtx(): Ctx | null {
  if (ctx) return ctx
  if (typeof window === 'undefined') return null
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

type Note = { f: number; t: number; d: number; type: OscillatorType; v: number }
/** Toques curtos (até ~1 s). Volume moderado; "urgente" é mais insistente. */
export const TONE_NOTES: Record<Tone, Note[]> = {
  suave: [{ f: 660, t: 0, d: 0.28, type: 'sine', v: 0.2 }, { f: 880, t: 0.3, d: 0.4, type: 'sine', v: 0.2 }],
  cozinha: [{ f: 1568, t: 0, d: 0.6, type: 'triangle', v: 0.35 }, { f: 1568, t: 0.45, d: 0.6, type: 'triangle', v: 0.35 }],
  duplo: [{ f: 880, t: 0, d: 0.18, type: 'sine', v: 0.35 }, { f: 1175, t: 0.22, d: 0.18, type: 'sine', v: 0.35 }],
  urgente: [0, 1, 2, 3].map((i) => ({ f: i % 2 ? 740 : 988, t: i * 0.16, d: 0.12, type: 'square' as const, v: 0.18 })),
}

function schedule(c: Ctx, tone: Tone) {
  const t0 = c.currentTime + 0.02
  for (const n of TONE_NOTES[tone]) {
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = n.type
    osc.frequency.value = n.f
    const s = t0 + n.t
    gain.gain.setValueAtTime(0.0001, s)
    gain.gain.exponentialRampToValueAtTime(n.v, s + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, s + n.d)
    osc.connect(gain).connect(c.destination)
    osc.start(s)
    osc.stop(s + n.d + 0.02)
  }
}

const emit = (detail: { played: boolean; tone: Tone; test?: boolean }) =>
  window.dispatchEvent(new CustomEvent('ordena:alert-sound', { detail }))

/** Toca o aviso de pedido novo. Sempre emite 'ordena:alert-sound' ({ played, tone }); com o som bloqueado, played:false. */
export function playAlert(tone: Tone = DEFAULT_PREFS.tone): boolean {
  const c = ctx
  const played = !!c && c.state === 'running'
  emit({ played, tone })
  if (!c || !played) return false
  schedule(c, isTone(tone) ? tone : DEFAULT_PREFS.tone)
  return true
}

/** "Testar som": chamar no clique. Libera o som do navegador e toca o toque escolhido (não conta como pedido). */
export async function testSound(tone: Tone): Promise<boolean> {
  const c = getCtx()
  if (!c) { emit({ played: false, tone, test: true }); return false }
  const resumed = c.state === 'running' ? Promise.resolve() : c.resume().catch(() => {})
  await resumed
  const played = c.state === 'running'
  emit({ played, tone, test: true })
  if (played) schedule(c, tone)
  return played
}
