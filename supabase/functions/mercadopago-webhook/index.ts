// Webhook do Mercado Pago. Valida a assinatura, consulta o pagamento na API (fonte da verdade)
// e só então aplica o resultado pelo motor (service_apply_checkout), de forma idempotente.
// Deploy com verify_jwt = false (o Mercado Pago não envia JWT do Supabase).
import { serviceClient } from '../_shared/http.ts'
import { mp, mpAccount, mpEnv, signatureProblem } from '../_shared/mercadopago.ts'

interface Payment { id: number; status: string; external_reference: string | null; transaction_amount: number
  currency_id: string; live_mode: boolean; date_approved: string | null }

// LGPD (minimização): o pagamento completo do Mercado Pago traz nome, e-mail, CPF e IP do pagador.
// Guardamos só o necessário para conciliar a cobrança.
function minimal(p: Payment & Record<string, unknown>) {
  return { id: p.id, status: p.status, status_detail: p.status_detail ?? null, external_reference: p.external_reference,
    transaction_amount: p.transaction_amount, currency_id: p.currency_id, live_mode: p.live_mode, date_approved: p.date_approved,
    payment_method_id: p.payment_method_id ?? null, payment_type_id: p.payment_type_id ?? null }
}

const map: Record<string, string> = { approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', refunded: 'refunded', charged_back: 'refunded' }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })
  const url = new URL(req.url)
  const body = await req.json().catch(() => ({})) as { type?: string; action?: string; data?: { id?: string | number } }
  const type = body.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic')
  const dataId = String(url.searchParams.get('data.id') ?? body.data?.id ?? '')
  if (type !== 'payment' || !dataId) {
    // Não processa, mas, se vier assinado, registra se a assinatura confere (útil com o simulador do Mercado Pago).
    if (dataId && req.headers.get('x-signature') && Deno.env.get('MP_WEBHOOK_SECRET')) {
      const problem = await signatureProblem(req, dataId)
      const kind = String(type ?? '?').replace(/[^a-z_.]/gi, '').slice(0, 40)
      console.log(`Notificação ignorada (tipo ${kind}): ${problem ? 'assinatura inválida — ' + problem : 'assinatura válida'}`)
    }
    return new Response('ignored', { status: 200 })
  }
  if (!Deno.env.get('MP_WEBHOOK_SECRET') || !Deno.env.get('MP_ACCESS_TOKEN')) {
    console.error('Mercado Pago não configurado: defina MP_WEBHOOK_SECRET e MP_ACCESS_TOKEN')
    return new Response('not configured', { status: 503 }) // o Mercado Pago reenvia depois
  }
  const problem = await signatureProblem(req, dataId)
  if (problem) { console.warn('Webhook recusado:', problem, '| data.id', dataId); return new Response('invalid signature', { status: 401 }) }

  const svc = serviceClient()
  let payment: Payment & Record<string, unknown>
  try { payment = await mp<Payment & Record<string, unknown>>(`/v1/payments/${encodeURIComponent(dataId)}`) }
  catch (e) { console.error('Falha ao consultar pagamento', dataId, e instanceof Error ? e.message : ''); return new Response('fetch failed', { status: 502 }) } // MP tenta de novo

  const key = `payment:${payment.id}:${payment.status}`
  const ins = await svc.from('payment_webhook_events').insert({ provider: 'mercadopago', event_key: key, payload: { type, action: body.action ?? null, data_id: dataId, payment: minimal(payment) } }).select('id').maybeSingle()
  if (ins.error) {
    if (ins.error.code === '23505') return new Response('duplicate', { status: 200 })
    console.error('Falha ao registrar webhook', ins.error.code); return new Response('db error', { status: 500 })
  }
  const finish = (result: string) => svc.from('payment_webhook_events').update({ processed_at: new Date().toISOString(), result }).eq('id', ins.data!.id)

  // Em sandbox só valem pagamentos de teste: live_mode=false (credenciais TEST-) ou pagamento visto por uma conta
  // de USUÁRIO DE TESTE (credenciais APP_USR- de teste, cujos pagamentos podem vir com live_mode=true).
  // Em produção, pagamento de teste nunca ativa plano.
  const testPayment = !payment.live_mode || (mpEnv() === 'sandbox' && (await mpAccount().then((a) => a.test, () => false)))
  if ((mpEnv() === 'sandbox') !== testPayment) { await finish('ambiente divergente (sandbox x produção)'); return new Response('env mismatch', { status: 200 }) }
  const status = map[payment.status]
  if (!status || !payment.external_reference) { await finish(`sem ação (status ${payment.status})`); return new Response('ok', { status: 200 }) }
  if (payment.currency_id !== 'BRL') { await finish('moeda inesperada'); return new Response('ok', { status: 200 }) }

  const r = await svc.rpc('service_apply_checkout', { p_checkout: payment.external_reference, p_status: status,
    p_provider_payment_id: String(payment.id), p_amount: payment.transaction_amount, p_raw: minimal(payment) })
  // Erros de regra (cobrança expirada, valor menor) ficam registrados para o MASTER revisar; não reenvia.
  await finish(r.error ? `erro: ${r.error.message}` : JSON.stringify(r.data))
  return new Response('ok', { status: 200 })
})
