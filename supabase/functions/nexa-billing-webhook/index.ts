// ORDENA NEXA: webhook próprio do Mercado Pago (não substitui nem altera o mercadopago-webhook do plano principal).
// Valida a assinatura, consulta o pagamento na API (fonte da verdade) e só então aplica pelo banco
// (service_nexa_apply_checkout), de forma idempotente. Deploy com verify_jwt = false (o Mercado Pago não envia JWT).
import { serviceClient } from '../_shared/http.ts'
import { mp, mpAccount, mpEnv, signatureProblem } from '../_shared/mercadopago.ts'
import { nexaEventKey, nexaMinimal, nexaPaymentDecision } from '../_shared/nexa.ts'

interface Payment { id: number; status: string; external_reference: string | null; transaction_amount: number
  currency_id: string; live_mode: boolean }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })
  const url = new URL(req.url)
  const body = await req.json().catch(() => ({})) as { type?: string; action?: string; data?: { id?: string | number } }
  const type = body.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic')
  const dataId = String(url.searchParams.get('data.id') ?? body.data?.id ?? '')
  if (type !== 'payment' || !/^[0-9]{1,30}$/.test(dataId)) return new Response('ignored', { status: 200 })
  if (!Deno.env.get('MP_WEBHOOK_SECRET') || !Deno.env.get('MP_ACCESS_TOKEN')) {
    console.error('NEXA: Mercado Pago não configurado (MP_WEBHOOK_SECRET e MP_ACCESS_TOKEN)')
    return new Response('not configured', { status: 503 }) // o Mercado Pago reenvia depois
  }
  const problem = await signatureProblem(req, dataId)
  if (problem) { console.warn('NEXA: webhook recusado:', problem); return new Response('invalid signature', { status: 401 }) }

  let payment: Payment & Record<string, unknown>
  try { payment = await mp<Payment & Record<string, unknown>>(`/v1/payments/${encodeURIComponent(dataId)}`) }
  catch (e) { console.error('NEXA: falha ao consultar pagamento', e instanceof Error ? e.message.slice(0, 200) : ''); return new Response('fetch failed', { status: 502 }) }

  // Pagamento do plano principal (ou de outro produto) que chegou aqui: não registra nem aplica nada.
  if (!String(payment.external_reference ?? '').startsWith('nexa:')) return new Response('not nexa', { status: 200 })

  const svc = serviceClient()
  const ins = await svc.from('payment_webhook_events').insert({ provider: 'mercadopago', event_key: nexaEventKey(payment.id, payment.status),
    payload: { product: 'nexa', type, action: body.action ?? null, data_id: dataId, payment: nexaMinimal(payment) } }).select('id').maybeSingle()
  if (ins.error) {
    if (ins.error.code === '23505') return new Response('duplicate', { status: 200 })
    console.error('NEXA: falha ao registrar webhook', ins.error.code); return new Response('db error', { status: 500 })
  }
  const finish = (result: string) => svc.from('payment_webhook_events').update({ processed_at: new Date().toISOString(), result: result.slice(0, 500) }).eq('id', ins.data!.id)

  const sellerIsTest = mpEnv() === 'sandbox' ? await mpAccount().then((a) => a.test, () => false) : false
  const d = nexaPaymentDecision(payment, mpEnv(), sellerIsTest)
  if (!d.apply) { await finish(d.reason); return new Response('ok', { status: 200 }) }

  const r = await svc.rpc('service_nexa_apply_checkout', { p_checkout: d.checkoutId, p_status: d.status,
    p_provider_payment_id: String(payment.id), p_amount: payment.transaction_amount, p_raw: nexaMinimal(payment) })
  // Erros de regra (valor menor, cobrança estornada) ficam registrados para o NEXA MASTER revisar; não reenvia.
  await finish(r.error ? `erro: ${r.error.message}` : JSON.stringify(r.data))
  return new Response('ok', { status: 200 })
})
