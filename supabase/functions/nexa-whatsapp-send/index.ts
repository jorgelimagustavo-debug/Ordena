// ORDENA NEXA — envio pela WhatsApp Cloud API. Consome 'whatsapp.send_requested' (SKIP LOCKED), pega o token do Vault no
// banco (service_nexa_outbound, só service_role), envia e grava sent/failed. Erro transitório (429/5xx/rede) volta para a
// fila com backoff; o status delivered/read chega depois pelo webhook.
// Dois chamadores: (1) interno (x-nexa-internal), que esvazia a fila; (2) a Central da loja (JWT do usuário) pedindo o envio
// imediato de UMA mensagem — só se o usuário enxerga a mensagem pela RLS (nexa.manage na loja dela).
import { cors, env, serviceClient, userClient } from '../_shared/http.ts'
import { INTERNAL_HEADER, drainQueue, isInternalCall, processSendEvent, sendOneNow, type Rpc } from '../_shared/nexa-worker.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const svc = serviceClient()
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await svc.rpc(fn, args)
    if (error) throw new Error(`${fn}:${error.code ?? 'erro'}`)
    return data
  }
  const deps = { rpc, fetch, supabaseUrl: env('SUPABASE_URL'), graphVersion: Deno.env.get('NEXA_WA_GRAPH_VERSION') ?? undefined }
  const worker = `send-${crypto.randomUUID().slice(0, 8)}`

  if (isInternalCall(req.headers.get(INTERNAL_HEADER), Deno.env.get('NEXA_INTERNAL_SECRET'))) {
    const r = await drainQueue(rpc, worker, 'whatsapp.send_requested', 20, (p) => processSendEvent(deps, p))
    console.log('nexa send', JSON.stringify(r.results))
    return json({ processed: r.processed })
  }

  // Central da loja
  if (!req.headers.get('Authorization')) return json({ error: 'forbidden' }, 403)
  const body = await req.json().catch(() => ({})) as { message_id?: unknown }
  const id = typeof body.message_id === 'string' && UUID.test(body.message_id) ? body.message_id : null
  if (!id) return json({ error: 'Mensagem inválida' }, 400)
  const user = userClient(req)
  const { data: auth } = await user.auth.getUser()
  if (!auth?.user) return json({ error: 'Não autenticado' }, 401)
  const { data: row } = await user.from('nexa_messages').select('id, direction, sender_type').eq('id', id).maybeSingle()
  if (!row || row.direction !== 'out' || row.sender_type !== 'human') return json({ error: 'Mensagem não encontrada' }, 404)
  const result = await sendOneNow(deps, worker, id)
  return json({ result: result.split(':')[0] })
})
