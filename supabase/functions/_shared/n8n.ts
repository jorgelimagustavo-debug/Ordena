// Ponte de webhooks ORDENA → n8n: contrato dos eventos, assinatura e envio.
//
// ONDE RODA: só no servidor (Edge Function `n8n-bridge`). Este arquivo não usa APIs do Deno para poder ser testado
// pelo vitest (src/lib/n8n.test.ts), mas NUNCA deve ser importado pelo app (src/): a URL e o segredo do n8n vivem
// apenas nos segredos da Edge Function (N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET) e não existem no bundle público.
//
// DESLIGADO POR PADRÃO: sem URL https válida e sem segredo com 32+ caracteres, `bridgeConfig` devolve enabled=false e
// `deliver` não faz nenhuma requisição. Lojas de teste (is_test, slugs qa-/teste-) nunca são enviadas.
//
// TOLERANTE A FALHAS: `deliver` nunca lança erro, tem prazo curto (padrão 2,5 s) e não segue redirecionamento.
// Quem chama não espera o resultado para concluir o pedido, o avanço de status ou o convite.

export const BRIDGE_VERSION = 1

export const EVENT_TYPES = ['order.created', 'order.status_changed', 'staff.access_created'] as const
export type EventType = (typeof EVENT_TYPES)[number]

const FULFILLMENT = ['delivery', 'pickup', 'dine_in'] as const
const ORDER_STATUS = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'] as const
const BASE_ROLE = ['owner', 'manager', 'attendant', 'kitchen', 'courier', 'custom'] as const
const ACCESS_KIND = ['invite', 'existing_account'] as const

type Tenant = { id: string; slug: string }
export type EventData = {
  'order.created': { tenant: Tenant; order: { id: string; fulfillment: string; payment_method: string; items_count: number; created_at: string } }
  'order.status_changed': { tenant: Tenant; order: { id: string }; from: string; to: string; changed_at: string }
  'staff.access_created': { tenant: Tenant; role: string; kind: string; created_at: string }
}
export type BridgeEvent<T extends EventType = EventType> = {
  id: string; type: T; version: number; occurred_at: string; data: EventData[T]
}

// ---- Lista fechada de campos -------------------------------------------------------------------------------------
// Cada evento é MONTADO campo a campo a partir de valores lidos do banco pelo servidor; qualquer outro campo da
// entrada é descartado. Nada de nome, telefone, endereço, e-mail, valores, observações, tokens ou links de acesso.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/
const KEY = /^[a-z][a-z0-9_]{1,30}$/

function uuid(v: unknown): string { if (typeof v !== 'string' || !UUID.test(v)) throw new Error('id inválido'); return v.toLowerCase() }
function oneOf<T extends readonly string[]>(list: T, v: unknown): T[number] {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw new Error('valor fora da lista'); return v as T[number]
}
function key(v: unknown): string { if (typeof v !== 'string' || !KEY.test(v)) throw new Error('chave inválida'); return v }
function iso(v: unknown): string {
  const d = new Date(typeof v === 'string' || typeof v === 'number' || v instanceof Date ? v : NaN)
  if (Number.isNaN(d.getTime())) throw new Error('data inválida'); return d.toISOString()
}
function count(v: unknown): number {
  const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 10000) throw new Error('contagem inválida'); return n
}
function tenant(v: unknown): Tenant {
  const t = (v ?? {}) as Record<string, unknown>
  if (typeof t.slug !== 'string' || !SLUG.test(t.slug)) throw new Error('loja inválida')
  return { id: uuid(t.id), slug: t.slug }
}

/** Monta o evento só com os campos permitidos. Lança erro se algum campo obrigatório for inválido. */
export function buildEvent<T extends EventType>(type: T, raw: Record<string, unknown>, now: Date = new Date()): BridgeEvent<T> {
  const r = raw ?? {}
  let data: EventData[EventType]
  let ref: string
  switch (type) {
    case 'order.created': {
      const o = (r.order ?? {}) as Record<string, unknown>
      data = { tenant: tenant(r.tenant), order: { id: uuid(o.id), fulfillment: oneOf(FULFILLMENT, o.fulfillment),
        payment_method: key(o.payment_method), items_count: count(o.items_count), created_at: iso(o.created_at) } }
      ref = data.order.id
      break
    }
    case 'order.status_changed': {
      const o = (r.order ?? {}) as Record<string, unknown>
      const from = oneOf(ORDER_STATUS, r.from), to = oneOf(ORDER_STATUS, r.to)
      if (from === to) throw new Error('status igual')
      data = { tenant: tenant(r.tenant), order: { id: uuid(o.id) }, from, to, changed_at: iso(r.changed_at) }
      // a mesma transição gravada duas vezes no histórico gera dois eventos; a chave do histórico (history_id) os separa
      ref = `${data.order.id}:${count(r.history_id)}`
      break
    }
    case 'staff.access_created': {
      data = { tenant: tenant(r.tenant), role: oneOf(BASE_ROLE, r.role), kind: oneOf(ACCESS_KIND, r.kind), created_at: iso(r.created_at) }
      ref = uuid(r.member_id)
      break
    }
    default: throw new Error('tipo de evento desconhecido')
  }
  // id estável por fato (não por envio): o n8n deve ignorar um id já processado (reenvio ou clique repetido)
  return { id: `${type}:${ref}`, type, version: BRIDGE_VERSION, occurred_at: now.toISOString(), data: data as EventData[T] }
}

// ---- Bloqueio de lojas de teste ----------------------------------------------------------------------------------

export function isTestTenant(t: { is_test?: boolean | null; slug?: string | null }): boolean {
  return !!t.is_test || /^(qa|teste)-/.test(t.slug ?? '')
}

// ---- Configuração (segredos da Edge Function) --------------------------------------------------------------------

export type BridgeConfig = { enabled: boolean; reason?: string; url?: string; secret?: string; timeoutMs: number; events: Set<EventType> }

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//

/**
 * Lê a configuração por uma função de leitura (Deno.env.get no servidor, objeto nos testes).
 * N8N_WEBHOOK_URL: https obrigatório (http só para localhost no desenvolvimento).
 * N8N_WEBHOOK_SECRET: 32+ caracteres. N8N_EVENTS: lista opcional "a,b" (padrão: todos). N8N_TIMEOUT_MS: 500..5000.
 */
export function bridgeConfig(get: (name: string) => string | undefined): BridgeConfig {
  const t = Number(get('N8N_TIMEOUT_MS'))
  const timeoutMs = Number.isFinite(t) && t >= 500 && t <= 5000 ? Math.round(t) : 2500
  const listed = (get('N8N_EVENTS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const events = new Set<EventType>(listed.length ? EVENT_TYPES.filter((e) => listed.includes(e)) : EVENT_TYPES)
  const url = (get('N8N_WEBHOOK_URL') ?? '').trim()
  const secret = get('N8N_WEBHOOK_SECRET') ?? ''
  const off = (reason: string): BridgeConfig => ({ enabled: false, reason, timeoutMs, events })
  if (!url) return off('sem N8N_WEBHOOK_URL')
  let parsed: URL
  try { parsed = new URL(url) } catch { return off('N8N_WEBHOOK_URL inválida') }
  if (parsed.username || parsed.password) return off('N8N_WEBHOOK_URL não pode ter usuário/senha')
  if (parsed.protocol !== 'https:' && !LOCAL.test(parsed.href)) return off('N8N_WEBHOOK_URL precisa ser https')
  if (secret.length < 32) return off('N8N_WEBHOOK_SECRET ausente ou curto (mínimo 32 caracteres)')
  if (!events.size) return off('N8N_EVENTS não tem nenhum evento conhecido')
  return { enabled: true, url: parsed.href, secret, timeoutMs, events }
}

// ---- Assinatura (HMAC-SHA256) ------------------------------------------------------------------------------------
// Cabeçalho X-Ordena-Signature: "t=<segundos unix>,v1=<hex>", com v1 = HMAC-SHA256(segredo, "<t>.<corpo exato>").

const enc = new TextEncoder()
async function hmacHex(secret: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(message)))).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function signBody(secret: string, body: string, unixSeconds: number): Promise<string> {
  return `t=${unixSeconds},v1=${await hmacHex(secret, `${unixSeconds}.${body}`)}`
}

/** Conferência do lado de quem recebe (o fluxo do n8n faz a mesma conta; ver docs/N8N.md). */
export async function verifyBody(secret: string, body: string, header: string | null, nowSeconds: number, toleranceSeconds = 300): Promise<boolean> {
  const m = /^t=(\d{9,11}),v1=([0-9a-f]{64})$/.exec(header ?? '')
  if (!m || !secret) return false
  const t = Number(m[1])
  if (Math.abs(nowSeconds - t) > toleranceSeconds) return false
  const expected = await hmacHex(secret, `${t}.${body}`)
  let diff = 0
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i)
  return diff === 0
}

// ---- Envio ----------------------------------------------------------------------------------------------------

export type DeliverResult = { status: 'disabled' | 'filtered' | 'sent' | 'rejected' | 'timeout' | 'failed'; http?: number }
type FetchLike = (url: string, init: RequestInit) => Promise<{ status: number }>

/** Envia um evento ao n8n. Nunca lança erro: devolve o que aconteceu (para log no servidor, sem dados do evento). */
export async function deliver(cfg: BridgeConfig, event: BridgeEvent, deps: { fetch?: FetchLike; now?: () => number } = {}): Promise<DeliverResult> {
  if (!cfg.enabled || !cfg.url || !cfg.secret) return { status: 'disabled' }
  if (!cfg.events.has(event.type)) return { status: 'filtered' }
  const doFetch: FetchLike = deps.fetch ?? ((u, i) => fetch(u, i))
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // o prazo vale mesmo que o fetch ignore o sinal de cancelamento
  const deadline = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => { ctrl.abort(); resolve('timeout') }, cfg.timeoutMs) })
  try {
    const body = JSON.stringify(event)
    const t = Math.floor((deps.now ?? Date.now)() / 1000)
    const sent = doFetch(cfg.url, {
      method: 'POST', body, signal: ctrl.signal, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'User-Agent': `ORDENA-Webhooks/${BRIDGE_VERSION}`,
        'X-Ordena-Event': event.type, 'X-Ordena-Delivery': event.id, 'X-Ordena-Signature': await signBody(cfg.secret, body, t) },
    })
    sent.catch(() => {}) // depois do prazo, uma falha tardia não pode virar erro não tratado
    const res = await Promise.race([sent, deadline])
    if (res === 'timeout') return { status: 'timeout' }
    return res.status >= 200 && res.status < 300 ? { status: 'sent', http: res.status } : { status: 'rejected', http: res.status }
  } catch {
    return { status: ctrl.signal.aborted ? 'timeout' : 'failed' }
  } finally {
    clearTimeout(timer)
  }
}
