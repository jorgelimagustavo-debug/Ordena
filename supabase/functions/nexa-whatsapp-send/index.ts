// ORDENA NEXA — envio pela WhatsApp Cloud API. Consome 'whatsapp.send_requested' (SKIP LOCKED), pega o token do Vault no
// banco (service_nexa_outbound, só service_role), envia e grava sent/failed. Erro transitório (429/5xx/rede) volta para a
// fila com backoff; o status delivered/read chega depois pelo webhook. Só aceita chamada interna.
import { env, serviceClient } from '../_shared/http.ts'
import { INTERNAL_HEADER, drainQueue, isInternalCall, processSendEvent, type Rpc } from '../_shared/nexa-worker.ts'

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
  const r = await drainQueue(rpc, `send-${crypto.randomUUID().slice(0, 8)}`, 'whatsapp.send_requested', 20,
    (p) => processSendEvent({ rpc, fetch, supabaseUrl: env('SUPABASE_URL'), graphVersion: Deno.env.get('NEXA_WA_GRAPH_VERSION') ?? undefined }, p))
  console.log('nexa send', JSON.stringify(r.results))
  return json({ processed: r.processed })
})
