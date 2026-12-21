// ORDENA NEXA — webhook oficial do WhatsApp Cloud API (Meta).
// GET: desafio de verificação (hub.verify_token). POST: assinatura HMAC X-Hub-Signature-256 com o App Secret, deduplicação
// por wamid no banco, enfileiramento e resposta 200 rápida. A IA roda depois, no nexa-queue-worker (acionado em segundo plano).
import { env, serviceClient } from '../_shared/http.ts'
import { WA_MAX_BODY_BYTES, parseWebhook, verifyMetaSignature, verifySubscription } from '../_shared/nexa-whatsapp.ts'
import { INTERNAL_HEADER } from '../_shared/nexa-worker.ts'

const text = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } })

function background(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(p); else p.catch(() => undefined)
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  if (req.method === 'GET') {
    const challenge = verifySubscription(url.searchParams, Deno.env.get('NEXA_WA_VERIFY_TOKEN'))
    return challenge === null ? text('forbidden', 403) : text(challenge)
  }
  if (req.method !== 'POST') return text('method not allowed', 405)

  const secret = Deno.env.get('NEXA_WA_APP_SECRET')
  if (!secret) return text('not configured', 503) // sem App Secret não há como validar a origem: nada é aceito
  const len = Number(req.headers.get('content-length') ?? '0')
  if (len > WA_MAX_BODY_BYTES) return text('too large', 413)
  const raw = new Uint8Array(await req.arrayBuffer())
  if (raw.length > WA_MAX_BODY_BYTES) return text('too large', 413)
  if (!(await verifyMetaSignature(raw, req.headers.get('x-hub-signature-256'), secret))) return text('invalid signature', 401)

  let body: unknown
  try { body = JSON.parse(new TextDecoder().decode(raw)) } catch { return text('ok') } // assinado mas ilegível: aceita e ignora
  const parsed = parseWebhook(body)
  const svc = serviceClient()
  let stored = 0, debounce = 0
  for (const { phoneNumberId, message } of parsed.inbound) {
    const { data, error } = await svc.rpc('service_nexa_ingest_inbound', { p_phone_number_id: phoneNumberId, p_message: message })
    if (error) { console.error('nexa ingest', error.code); continue }
    if (data?.status === 'stored') { stored++; debounce = Math.max(debounce, Number(data.debounce_seconds ?? 0)) }
  }
  for (const { status } of parsed.statuses) {
    const { error } = await svc.rpc('service_nexa_apply_status', { p_wa_message_id: status.wa_message_id, p_status: status.status, p_error: status.error })
    if (error) console.error('nexa status', error.code)
  }

  // Aciona o worker depois do debounce (sem pg_net/cron nesta onda). A Meta já recebe o 200 sem esperar.
  const internal = Deno.env.get('NEXA_INTERNAL_SECRET')
  if (stored > 0 && internal) {
    background((async () => {
      await new Promise((r) => setTimeout(r, (debounce + 1) * 1000))
      await fetch(`${env('SUPABASE_URL')}/functions/v1/nexa-queue-worker`, { method: 'POST', headers: { [INTERNAL_HEADER]: internal } })
        .catch((e) => console.error('nexa worker trigger', e instanceof Error ? e.message : 'erro'))
    })())
  }
  return text('ok')
})
