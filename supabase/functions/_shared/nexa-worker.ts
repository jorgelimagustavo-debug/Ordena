// ORDENA NEXA — lógica do worker (fila -> IA -> envio), sem Deno: as Edge Functions só injetam o banco (rpc), o fetch e
// os adapters. Tudo o que decide "responder ou não" está no banco (service_nexa_*); aqui só se orquestra.
import { runNexaAgent, type AudioAdapter, type ChatAdapter, type HistoryTurn, type PendingItem, type PriceTable, type VisionAdapter } from './nexa-ai-core.ts'
import { buildSendBody, fetchWhatsAppMedia, productImageUrl, sendWhatsApp, timingSafeEqual, type FetchLike, type WaOutbound } from './nexa-whatsapp.ts'

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>

export const INTERNAL_HEADER = 'x-nexa-internal'
/** Chamada interna (webhook -> worker -> envio): segredo próprio, comparado em tempo constante. Sem segredo configurado, nega. */
export function isInternalCall(header: string | null | undefined, secret: string | null | undefined): boolean {
  if (!secret || secret.length < 24 || !header) return false
  return timingSafeEqual(header, secret)
}

interface HistMsg { id: string; direction: 'in' | 'out'; sender_type: HistoryTurn['sender']; type: string; body: string | null;
  media: { media_id?: string; mime_type?: string; caption?: string } | null }

/** Separa o histórico em "já conversado" e "pendente" (mensagens do cliente depois da última resposta). */
export function splitHistory(rows: HistMsg[]): { history: HistoryTurn[]; pending: HistMsg[] } {
  let lastOut = -1
  rows.forEach((r, i) => { if (r.direction === 'out') lastOut = i })
  const before = rows.slice(0, lastOut + 1), after = rows.slice(lastOut + 1).filter((r) => r.direction === 'in')
  const history = before
    .map((r) => ({ sender: r.sender_type, text: r.body ?? (r.type === 'image' ? '[imagem]' : r.type === 'audio' ? '[áudio]' : '') }))
    .filter((h) => h.text)
    .slice(-12)
  return { history, pending: after.slice(-6) }
}

const AUDIO_MIME = /^audio\/(ogg|mpeg|mp4|aac|amr|wav|webm)$/
const IMAGE_MIME = /^image\/(jpeg|png|webp)$/

export interface ReplyDeps {
  rpc: Rpc
  fetch: FetchLike
  chat: ChatAdapter | null
  audio?: AudioAdapter | null
  vision?: VisionAdapter | null
  prices?: PriceTable
  appPublicUrl?: string | null
  graphVersion?: string
}

/** Processa um evento 'whatsapp.message_received'. Devolve um resumo curto (sem dados do cliente) para o log. */
export async function processReplyEvent(d: ReplyDeps, payload: { message_id?: string }): Promise<{ result: string; sendQueued: number }> {
  if (!payload?.message_id) return { result: 'invalid_payload', sendQueued: 0 }
  // Resposta SIM/NÃO a um resumo de pedido: decidida no banco, sem IA e sem consumir franquia
  const conf = await d.rpc('service_nexa_order_confirmation', { p_message: payload.message_id }) as { action?: string } | null
  if (conf?.action && conf.action !== 'none') return { result: `order:${conf.action}`, sendQueued: 1 }
  const begin = await d.rpc('service_nexa_begin_ai_reply', { p_message: payload.message_id }) as Record<string, any>
  if (begin.action === 'skip') return { result: `skip:${begin.reason}`, sendQueued: 0 }
  if (begin.action === 'retry') throw new RetryLater(`busy`)
  const conv = begin.conversation_id as string
  if (!d.chat) { // provedor de IA não configurado: devolve a franquia e não responde nada inventado
    await d.rpc('service_nexa_abort_ai_reply', { p_conversation: conv, p_refund: true })
    return { result: 'skip:ai_not_configured', sendQueued: 0 }
  }
  try {
    const { history, pending: raw } = splitHistory((begin.history ?? []) as HistMsg[])
    let access: { ok: boolean; token?: string } | null = null
    const pending: PendingItem[] = []
    for (const m of raw) {
      if (m.type === 'text') { pending.push({ type: 'text', text: m.body }); continue }
      if ((m.type === 'audio' || m.type === 'image') && m.media?.media_id) {
        access ??= await d.rpc('service_nexa_media_access', { p_conversation: conv }) as { ok: boolean; token?: string }
        let media = null
        if (access.ok && access.token) {
          try {
            const f = await fetchWhatsAppMedia(d.fetch, { token: access.token, mediaId: m.media.media_id, graphVersion: d.graphVersion,
              allowed: m.type === 'audio' ? AUDIO_MIME : IMAGE_MIME })
            media = { kind: m.type, mimeType: f.mimeType, data: f.data, caption: m.type === 'image' ? m.body : null } as const
          } catch { media = null }
        }
        pending.push({ type: m.type, text: m.type === 'image' ? m.body : null, media })
        continue
      }
      pending.push({ type: 'unsupported' })
    }
    const s = begin.settings ?? {}
    const slug = begin.store?.slug as string | undefined
    const result = await runNexaAgent({
      chat: d.chat, audio: d.audio, vision: d.vision, prices: d.prices, history, pending,
      tools: (name, args) => d.rpc('service_nexa_tool', { p_conversation: conv, p_tool: name, p_args: args }),
      context: {
        storeName: begin.store?.name ?? 'Loja', assistantName: s.assistant_name ?? 'Assistente', tone: s.tone ?? 'friendly',
        greeting: s.greeting, awayMessage: s.away_message, isOpen: !!begin.store?.is_open,
        menuUrl: d.appPublicUrl && slug ? `${d.appPublicUrl.replace(/\/+$/, '')}/${encodeURIComponent(slug)}` : null,
        catalogImagesEnabled: !!s.catalog_images_enabled, orderTakingEnabled: !!s.order_taking_enabled, audioReplyEnabled: !!s.audio_reply_enabled, handoffEnabled: s.handoff_enabled !== false,
      },
    })
    const fin = await d.rpc('service_nexa_finish_ai_reply', { p_conversation: conv, p_reply: result.reply, p_usage: result.usage }) as { message_ids?: string[] }
    return { result: result.outcome, sendQueued: fin.message_ids?.length ?? 0 }
  } catch (e) {
    await d.rpc('service_nexa_abort_ai_reply', { p_conversation: conv, p_refund: true }).catch(() => undefined)
    throw e
  }
}

export class RetryLater extends Error {}

export interface SendDeps { rpc: Rpc; fetch: FetchLike; supabaseUrl: string; graphVersion?: string }

/** Processa um evento 'whatsapp.send_requested': envia UMA mensagem e grava o resultado. Erro transitório -> RetryLater. */
export async function processSendEvent(d: SendDeps, payload: { message_id?: string }): Promise<string> {
  if (!payload?.message_id) return 'invalid_payload'
  const o = await d.rpc('service_nexa_outbound', { p_message: payload.message_id }) as Record<string, any>
  if (o.action === 'skip') return `skip:${o.reason}`
  if (o.action === 'fail') { await d.rpc('service_nexa_mark_sent', { p_message: payload.message_id, p_wa_message_id: null, p_error: o.reason }); return `failed:${o.reason}` }
  if (!o.token) { await d.rpc('service_nexa_mark_sent', { p_message: payload.message_id, p_wa_message_id: null, p_error: 'token_not_configured' }); return 'failed:token_not_configured' }
  let msg: WaOutbound
  if (o.type === 'image' && o.media?.image_path) msg = { type: 'image', link: productImageUrl(d.supabaseUrl, o.media.image_path), caption: o.body }
  else msg = { type: 'text', body: String(o.body ?? '') }
  const r = await sendWhatsApp(d.fetch, { token: o.token, phoneNumberId: o.phone_number_id, body: buildSendBody(o.to, msg), graphVersion: d.graphVersion })
  if (r.ok) { await d.rpc('service_nexa_mark_sent', { p_message: payload.message_id, p_wa_message_id: r.wamid, p_error: null }); return 'sent' }
  if (r.retry) throw new RetryLater(r.error ?? 'retry')
  await d.rpc('service_nexa_mark_sent', { p_message: payload.message_id, p_wa_message_id: null, p_error: r.error })
  return `failed:${r.error}`
}

/** Consome a fila de um tipo de evento: claim (SKIP LOCKED) -> processa -> finish (retry com backoff / dead letter no banco). */
export async function drainQueue(rpc: Rpc, worker: string, kind: string, limit: number,
  handle: (payload: Record<string, unknown>) => Promise<string>): Promise<{ processed: number; results: string[] }> {
  const events = await rpc('service_nexa_claim_events_by_kind', { p_worker: worker, p_kinds: [kind], p_limit: limit }) as { id: number; payload: Record<string, unknown> }[]
  const results: string[] = []
  for (const ev of events ?? []) {
    try {
      results.push(await handle(ev.payload ?? {}))
      await rpc('service_nexa_finish_event', { p_id: ev.id, p_ok: true, p_error: null })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'erro'
      results.push(`error:${msg.slice(0, 60)}`)
      await rpc('service_nexa_finish_event', { p_id: ev.id, p_ok: false, p_error: msg.slice(0, 300) }).catch(() => undefined)
    }
  }
  return { processed: results.length, results }
}

/** Envio imediato de UMA mensagem (pedido pela Central): reserva o evento dela pela chave, para nunca enviar duas vezes. */
export async function sendOneNow(d: SendDeps, worker: string, messageId: string): Promise<string> {
  const evs = await d.rpc('service_nexa_claim_event_by_key', { p_worker: worker, p_key: `nexa:wa:out:${messageId}` }) as { id: number; payload: Record<string, unknown> }[]
  const ev = evs?.[0]
  if (!ev) return 'skip:not_pending' // já enviado ou em envio por outro processo
  try {
    const r = await processSendEvent(d, { message_id: messageId })
    await d.rpc('service_nexa_finish_event', { p_id: ev.id, p_ok: true, p_error: null })
    return r
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'erro'
    await d.rpc('service_nexa_finish_event', { p_id: ev.id, p_ok: false, p_error: msg.slice(0, 300) }).catch(() => undefined)
    return `retry:${msg.slice(0, 60)}`
  }
}

/** Reagendamento do próprio worker: só se houver evento vencendo em até maxSeconds e ainda houver saltos. */
export function nextHopDelayMs(due: { due?: number; next_at?: string | null } | null, nowMs: number, hop: number,
  opts: { maxHops?: number; maxSeconds?: number } = {}): number | null {
  const maxHops = opts.maxHops ?? 3, maxSeconds = opts.maxSeconds ?? 60
  if (!due || !due.due || !due.next_at || hop >= maxHops) return null
  const at = Date.parse(due.next_at)
  if (!Number.isFinite(at)) return null
  const wait = Math.max(at - nowMs, 0) + 1000
  return wait <= maxSeconds * 1000 ? wait : null
}
