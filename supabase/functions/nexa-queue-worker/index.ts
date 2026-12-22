// ORDENA NEXA — worker da fila: mensagens recebidas -> NEXA AI CORE -> respostas na fila de envio -> envio.
// Só aceita chamada interna (header x-nexa-internal = NEXA_INTERNAL_SECRET). Claim com SKIP LOCKED, debounce, assinatura
// ativa, franquia e lock humano são checados no banco (service_nexa_begin_ai_reply). Sem provedor de IA configurado,
// devolve a franquia e não responde nada.
import { env, serviceClient } from '../_shared/http.ts'
import { parsePriceTable } from '../_shared/nexa-ai-core.ts'
import { createGeminiAudio, createGeminiChat, createGeminiVision } from '../_shared/nexa-ai-gemini.ts'
import { INTERNAL_HEADER, drainQueue, isInternalCall, nextHopDelayMs, processReplyEvent, processSendEvent, type Rpc } from '../_shared/nexa-worker.ts'

const HOP_HEADER = 'x-nexa-hop'
function background(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(p); else p.catch(() => undefined)
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  if (!isInternalCall(req.headers.get(INTERNAL_HEADER), Deno.env.get('NEXA_INTERNAL_SECRET'))) return json({ error: 'forbidden' }, 403)
  const svc = serviceClient()
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await svc.rpc(fn, args)
    if (error) throw new Error(`${fn}:${error.code ?? 'erro'}`)
    return data
  }
  const provider = (Deno.env.get('NEXA_AI_PROVIDER') ?? 'gemini').toLowerCase()
  const apiKey = Deno.env.get('GEMINI_API_KEY') ?? Deno.env.get('NEXA_AI_API_KEY')
  const model = Deno.env.get('NEXA_AI_MODEL')
  const mediaModel = Deno.env.get('NEXA_AI_MEDIA_MODEL') ?? model
  const ready = provider === 'gemini' && !!apiKey && !!model
  const graphVersion = Deno.env.get('NEXA_WA_GRAPH_VERSION') ?? undefined
  const worker = `qw-${crypto.randomUUID().slice(0, 8)}`

  const replies = await drainQueue(rpc, worker, 'whatsapp.message_received', 10, async (p) => {
    const r = await processReplyEvent({
      rpc, fetch, graphVersion, appPublicUrl: Deno.env.get('APP_PUBLIC_URL'),
      prices: parsePriceTable(Deno.env.get('NEXA_AI_PRICE_TABLE')),
      chat: ready ? createGeminiChat({ apiKey: apiKey!, model: model! }) : null,
      audio: ready ? createGeminiAudio({ apiKey: apiKey!, model: mediaModel! }) : null,
      vision: ready ? createGeminiVision({ apiKey: apiKey!, model: mediaModel! }) : null,
    }, p)
    return r.result
  })
  const sends = await drainQueue(rpc, worker, 'whatsapp.send_requested', 20,
    (p) => processSendEvent({ rpc, fetch, supabaseUrl: env('SUPABASE_URL'), graphVersion }, p))
  // Só contagens e códigos: nada de texto de cliente, telefone ou token no log
  // Reagendamento curto (sem esperar a próxima mensagem do cliente): retentativas que vencem em até 60 s. Prazos maiores
  // ficam com a rotina por minuto do banco (ordena_nexa_tick, que aciona este worker quando o pg_net estiver ativo).
  const hop = Math.max(0, Number(req.headers.get(HOP_HEADER) ?? '0') | 0)
  const due = await rpc('service_nexa_queue_due', { p_within_seconds: 60 }).catch(() => null) as { due?: number; next_at?: string | null } | null
  const wait = nextHopDelayMs(due, Date.now(), hop)
  if (wait !== null) {
    const secret = Deno.env.get('NEXA_INTERNAL_SECRET')!
    background((async () => {
      await new Promise((r) => setTimeout(r, wait))
      await fetch(`${env('SUPABASE_URL')}/functions/v1/nexa-queue-worker`, { method: 'POST', headers: { [INTERNAL_HEADER]: secret, [HOP_HEADER]: String(hop + 1) } })
        .catch((e) => console.error('nexa worker hop', e instanceof Error ? e.message : 'erro'))
    })())
  }
  console.log('nexa worker', JSON.stringify({ replies: replies.results, sends: sends.results, hop, rescheduled_ms: wait }))
  return json({ replies: replies.processed, sends: sends.processed, ai_configured: ready, rescheduled: wait !== null })
})
