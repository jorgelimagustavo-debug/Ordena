// ORDENA NEXA — worker da fila: mensagens recebidas -> NEXA AI CORE -> respostas na fila de envio -> envio.
// Só aceita chamada interna (header x-nexa-internal = NEXA_INTERNAL_SECRET). Claim com SKIP LOCKED, debounce, assinatura
// ativa, franquia e lock humano são checados no banco (service_nexa_begin_ai_reply). Sem provedor de IA configurado,
// devolve a franquia e não responde nada.
import { env, serviceClient } from '../_shared/http.ts'
import { parsePriceTable } from '../_shared/nexa-ai-core.ts'
import { createGeminiAudio, createGeminiChat, createGeminiVision } from '../_shared/nexa-ai-gemini.ts'
import { INTERNAL_HEADER, drainQueue, isInternalCall, processReplyEvent, processSendEvent, type Rpc } from '../_shared/nexa-worker.ts'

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
  console.log('nexa worker', JSON.stringify({ replies: replies.results, sends: sends.results }))
  return json({ replies: replies.processed, sends: sends.processed, ai_configured: ready })
})
