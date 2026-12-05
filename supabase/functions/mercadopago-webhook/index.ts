// Webhook do Mercado Pago. Valida a assinatura, consulta o pagamento na API (fonte da verdade)
// e só então aplica o resultado pelo motor (service_apply_checkout), de forma idempotente.
// Deploy com verify_jwt = false (o Mercado Pago não envia JWT do Supabase).
import { serviceClient } from '../_shared/http.ts'
import { mp, mpEnv, verifySignature } from '../_shared/mercadopago.ts'

interface Payment { id: number; status: string; external_reference: string | null; transaction_amount: number
  currency_id: string; live_mode: boolean; date_approved: string | null }

const map: Record<string, string> = { approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', refunded: 'refunded', charged_back: 'refunded' }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })
  const url = new URL(req.url)
  const body = await req.json().catch(() => ({})) as { type?: string; action?: string; data?: { id?: string | number } }
  const type = body.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic')
  const dataId = String(url.searchParams.get('data.id') ?? body.data?.id ?? '')
  if (type !== 'payment' || !dataId) return new Response('ignored', { status: 200 })
  if (!Deno.env.get('MP_WEBHOOK_SECRET') || !Deno.env.get('MP_ACCESS_TOKEN')) {
    console.error('Mercado Pago não configurado: defina MP_WEBHOOK_SECRET e MP_ACCESS_TOKEN')
    return new Response('not configured', { status: 503 }) // o Mercado Pago reenvia depois
  }
  if (!(await verifySignature(req, dataId))) return new Response('invalid signature', { status: 401 })

  const svc = serviceClient()
  let payment: Payment
  try { payment = await mp<Payment>(`/v1/payments/${encodeURIComponent(dataId)}`) }
  catch (e) { console.error(e); return new Response('fetch failed', { status: 502 }) } // MP tenta de novo

  const key = `payment:${payment.id}:${payment.status}`
  const ins = await svc.from('payment_webhook_events').insert({ provider: 'mercadopago', event_key: key, payload: { body, payment } }).select('id').maybeSingle()
  if (ins.error) {
    if (ins.error.code === '23505') return new Response('duplicate', { status: 200 })
    console.error(ins.error); return new Response('db error', { status: 500 })
  }
  const finish = (result: string) => svc.from('payment_webhook_events').update({ processed_at: new Date().toISOString(), result }).eq('id', ins.data!.id)

  if ((mpEnv() === 'sandbox') === payment.live_mode) { await finish('ambiente divergente (sandbox x produção)'); return new Response('env mismatch', { status: 200 }) }
  const status = map[payment.status]
  if (!status || !payment.external_reference) { await finish(`sem ação (status ${payment.status})`); return new Response('ok', { status: 200 }) }
  if (payment.currency_id !== 'BRL') { await finish('moeda inesperada'); return new Response('ok', { status: 200 }) }

  const r = await svc.rpc('service_apply_checkout', { p_checkout: payment.external_reference, p_status: status,
    p_provider_payment_id: String(payment.id), p_amount: payment.transaction_amount, p_raw: payment })
  // Erros de regra (cobrança expirada, valor menor) ficam registrados para o MASTER revisar; não reenvia.
  await finish(r.error ? `erro: ${r.error.message}` : JSON.stringify(r.data))
  return new Response('ok', { status: 200 })
})
