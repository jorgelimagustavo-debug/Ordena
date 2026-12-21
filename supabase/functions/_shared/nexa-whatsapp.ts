// ORDENA NEXA — regras puras do WhatsApp Cloud API (Meta), sem Deno nem segredos fixos: usadas pelas Edge Functions
// nexa-whatsapp-webhook, nexa-queue-worker e nexa-whatsapp-send e testadas no vitest (Node).
// * Assinatura: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, corpo BRUTO). Comparação em tempo constante.
// * Nada aqui registra o conteúdo das mensagens em log; erros da Meta viram códigos curtos, sem dados do cliente.

const enc = new TextEncoder()

export const WA_GRAPH_DEFAULT_VERSION = 'v21.0'
export const WA_MAX_BODY_BYTES = 1_000_000
export const WA_MAX_MEDIA_BYTES = 10 * 1024 * 1024

function toBytes(v: string | Uint8Array): Uint8Array { return typeof v === 'string' ? enc.encode(v) : v }

export function timingSafeEqual(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const x = toBytes(a), y = toBytes(b)
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

export async function hmacSha256Hex(secret: string, body: string | Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, toBytes(body) as BufferSource))
  return Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Valida o X-Hub-Signature-256 da Meta sobre o corpo bruto. Sem segredo, sem cabeçalho ou formato errado: false. */
export async function verifyMetaSignature(rawBody: string | Uint8Array, header: string | null | undefined, appSecret: string | null | undefined): Promise<boolean> {
  if (!appSecret || appSecret.length < 16 || !header) return false
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim())
  if (!m) return false
  const expected = await hmacSha256Hex(appSecret, rawBody)
  return timingSafeEqual(expected, m[1].toLowerCase())
}

/** Desafio de verificação (GET): devolve o hub.challenge só com modo "subscribe" e token igual ao configurado. */
export function verifySubscription(params: URLSearchParams, verifyToken: string | null | undefined): string | null {
  if (!verifyToken || verifyToken.length < 16) return null
  const mode = params.get('hub.mode'), token = params.get('hub.verify_token'), challenge = params.get('hub.challenge')
  if (mode !== 'subscribe' || !token || !challenge || !/^[A-Za-z0-9_-]{1,200}$/.test(challenge)) return null
  return timingSafeEqual(token, verifyToken) ? challenge : null
}

// ---- Entrada --------------------------------------------------------------------------------------------------------
export type WaInboundType = 'text' | 'audio' | 'image' | 'unsupported'
export interface WaInbound {
  wa_message_id: string
  from: string
  profile_name: string | null
  type: WaInboundType
  text: string | null
  timestamp: string | null
  media: { id: string; mime_type: string | null; sha256: string | null; caption: string | null; voice: boolean | null } | null
}
export interface WaStatus { wa_message_id: string; status: 'sent' | 'delivered' | 'read' | 'failed'; error: string | null }
export interface WaParsed { inbound: { phoneNumberId: string; message: WaInbound }[]; statuses: { phoneNumberId: string; status: WaStatus }[] }

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown, max = 4096): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null)

function normalizeMessage(m: Obj, contacts: unknown[]): WaInbound | null {
  const id = str(m.id, 200), from = str(m.from, 20)
  if (!id || id.length < 8 || !from || !/^[0-9]{8,15}$/.test(from)) return null
  const contact = contacts.map(obj).find((c) => c && c.wa_id === from) ?? obj(contacts[0])
  const profile = str(obj(contact?.profile)?.name, 80)
  const base = { wa_message_id: id, from, profile_name: profile, timestamp: str(m.timestamp, 12), media: null, text: null }
  const type = str(m.type, 30)
  if (type === 'text') return { ...base, type: 'text', text: str(obj(m.text)?.body) }
  if (type === 'audio' || type === 'image') {
    const md = obj(m[type])
    const mediaId = str(md?.id, 100)
    if (!mediaId) return { ...base, type: 'unsupported' }
    return { ...base, type, text: type === 'image' ? str(md?.caption, 1024) : null,
      media: { id: mediaId, mime_type: str(md?.mime_type, 80), sha256: str(md?.sha256, 100), caption: type === 'image' ? str(md?.caption, 1024) : null,
               voice: typeof md?.voice === 'boolean' ? md.voice as boolean : null } }
  }
  // Respostas de botão/lista viram texto (o título escolhido); o resto não é tratado pela IA nesta onda
  if (type === 'button') return { ...base, type: 'text', text: str(obj(m.button)?.text, 256) }
  if (type === 'interactive') {
    const it = obj(m.interactive)
    const title = str(obj(it?.button_reply)?.title, 256) ?? str(obj(it?.list_reply)?.title, 256)
    return title ? { ...base, type: 'text', text: title } : { ...base, type: 'unsupported' }
  }
  return { ...base, type: 'unsupported' }
}

const STATUS = new Set(['sent', 'delivered', 'read', 'failed'])

/** Lê o corpo do webhook (whatsapp_business_account): mensagens recebidas e status de entrega, por phone_number_id. */
export function parseWebhook(body: unknown): WaParsed {
  const out: WaParsed = { inbound: [], statuses: [] }
  const root = obj(body)
  if (!root || root.object !== 'whatsapp_business_account') return out
  for (const entry of arr(root.entry).slice(0, 50)) {
    for (const change of arr(obj(entry)?.changes).slice(0, 50)) {
      const ch = obj(change)
      if (!ch || ch.field !== 'messages') continue
      const value = obj(ch.value)
      const phoneNumberId = str(obj(value?.metadata)?.phone_number_id, 40)
      if (!value || !phoneNumberId || !/^[0-9]{5,30}$/.test(phoneNumberId)) continue
      const contacts = arr(value.contacts)
      for (const m of arr(value.messages).slice(0, 100)) {
        const n = obj(m) && normalizeMessage(obj(m)!, contacts)
        if (n) out.inbound.push({ phoneNumberId, message: n })
      }
      for (const s of arr(value.statuses).slice(0, 100)) {
        const so = obj(s)
        const id = str(so?.id, 200), st = str(so?.status, 20)
        if (!id || !st || !STATUS.has(st)) continue
        const err = obj(arr(so?.errors)[0])
        out.statuses.push({ phoneNumberId, status: { wa_message_id: id, status: st as WaStatus['status'],
          error: err ? `meta_${String(err.code ?? 'erro').replace(/[^0-9a-z_]/gi, '').slice(0, 20)}` : null } })
      }
    }
  }
  return out
}

// ---- Saída -----------------------------------------------------------------------------------------------------------
export type WaOutbound = { type: 'text'; body: string } | { type: 'image'; link: string; caption?: string | null }

export function buildSendBody(to: string, msg: WaOutbound): Obj {
  if (!/^[0-9]{8,15}$/.test(to)) throw new Error('destino inválido')
  if (msg.type === 'text') {
    const body = msg.body.trim()
    if (!body || body.length > 4096) throw new Error('texto inválido')
    return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body } }
  }
  if (!/^https:\/\/[^\s]+$/.test(msg.link)) throw new Error('link da imagem inválido')
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'image',
    image: { link: msg.link, ...(msg.caption ? { caption: msg.caption.slice(0, 1024) } : {}) } }
}

/** URL pública da foto do produto (bucket público da vitrine). */
export function productImageUrl(supabaseUrl: string, imagePath: string): string {
  return `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/tenant-public/${imagePath.split('/').map(encodeURIComponent).join('/')}`
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
export interface SendResult { ok: boolean; wamid: string | null; error: string | null; retry: boolean }

/** Erro da Meta/rede -> código curto; "retry" só para falhas temporárias (limite, 5xx, rede). */
export function classifySendError(status: number, metaCode: unknown): { error: string; retry: boolean } {
  const code = String(metaCode ?? '').replace(/[^0-9]/g, '').slice(0, 10)
  if (status === 0) return { error: 'network', retry: true }
  if (status === 429 || code === '130429' || code === '131056' || code === '80007') return { error: `rate_limited${code ? '_' + code : ''}`, retry: true }
  if (status >= 500) return { error: `meta_${status}`, retry: true }
  if (code === '131047') return { error: 'outside_24h_window', retry: false }
  if (status === 401 || code === '190') return { error: 'token_invalid', retry: false }
  return { error: `meta_${code || status}`, retry: false }
}

export async function sendWhatsApp(fetcher: FetchLike, opts: { token: string; phoneNumberId: string; body: Obj; graphVersion?: string }): Promise<SendResult> {
  const url = `https://graph.facebook.com/${opts.graphVersion ?? WA_GRAPH_DEFAULT_VERSION}/${encodeURIComponent(opts.phoneNumberId)}/messages`
  let res: Response
  try {
    res = await fetcher(url, { method: 'POST', headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(opts.body) })
  } catch { return { ok: false, wamid: null, ...classifySendError(0, null) } }
  const data = await res.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { code?: unknown } }
  const wamid = data.messages?.[0]?.id ?? null
  if (res.ok && wamid) return { ok: true, wamid, error: null, retry: false }
  return { ok: false, wamid: null, ...classifySendError(res.ok ? 502 : res.status, data.error?.code) }
}

/** Baixa a mídia recebida (2 passos na Graph API), com limite de tamanho e tipo. Nada é gravado em disco. */
export async function fetchWhatsAppMedia(fetcher: FetchLike, opts: { token: string; mediaId: string; graphVersion?: string; maxBytes?: number;
  allowed: RegExp }): Promise<{ mimeType: string; data: Uint8Array }> {
  const max = opts.maxBytes ?? WA_MAX_MEDIA_BYTES
  const meta = await fetcher(`https://graph.facebook.com/${opts.graphVersion ?? WA_GRAPH_DEFAULT_VERSION}/${encodeURIComponent(opts.mediaId)}`,
    { headers: { Authorization: `Bearer ${opts.token}` } })
  if (!meta.ok) throw new Error(`media_meta_${meta.status}`)
  const info = await meta.json() as { url?: string; mime_type?: string; file_size?: number }
  const mimeType = (info.mime_type ?? '').split(';')[0].trim().toLowerCase()
  if (!info.url || !/^https:\/\//.test(info.url)) throw new Error('media_url')
  if (!opts.allowed.test(mimeType)) throw new Error('media_type')
  if (typeof info.file_size === 'number' && info.file_size > max) throw new Error('media_too_large')
  const bin = await fetcher(info.url, { headers: { Authorization: `Bearer ${opts.token}` } })
  if (!bin.ok) throw new Error(`media_download_${bin.status}`)
  const data = new Uint8Array(await bin.arrayBuffer())
  if (data.length > max) throw new Error('media_too_large')
  return { mimeType, data }
}
