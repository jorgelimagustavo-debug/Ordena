// Webhook do Mercado Pago. Valida a assinatura, grava a notificação numa fila durável (payment_webhook_inbox) e só
// então processa: consulta o pagamento na API (fonte da verdade, estado ATUAL) e aplica o resultado pelo motor
// (service_apply_checkout), de forma idempotente. Falha temporária não perde o evento: o item volta para a fila com
// espera crescente e é retomado pela varredura (feita DEPOIS de responder ao Mercado Pago) ou pelo reprocessamento
// protegido (token próprio MP_REPROCESS_TOKEN ou chave de serviço).
// Deploy com verify_jwt = false (o Mercado Pago não envia JWT do Supabase).
import { serviceClient } from '../_shared/http.ts'
import { mp, mpAccount, mpEnv, signatureProblem } from '../_shared/mercadopago.ts'

interface Payment { id: number; status: string; external_reference: string | null; transaction_amount: number
  currency_id: string; live_mode: boolean; date_approved: string | null }
type Svc = ReturnType<typeof serviceClient>
interface RpcErr { code?: string; message?: string }

// LGPD (minimização): o pagamento completo do Mercado Pago traz nome, e-mail, CPF e IP do pagador.
// Guardamos só o necessário para conciliar a cobrança.
function minimal(p: Payment & Record<string, unknown>) {
  return { id: p.id, status: p.status, status_detail: p.status_detail ?? null, external_reference: p.external_reference,
    transaction_amount: p.transaction_amount, currency_id: p.currency_id, live_mode: p.live_mode, date_approved: p.date_approved,
    payment_method_id: p.payment_method_id ?? null, payment_type_id: p.payment_type_id ?? null }
}

// Estados do Mercado Pago que o motor trata. Estorno e chargeback são distintos (o chargeback fica registrado como tal).
const map: Record<string, string> = { approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', refunded: 'refunded', charged_back: 'charged_back' }

/**
 * Falha que vale tentar de novo: banco/PostgREST indisponível, conflito de concorrência, tempo esgotado e também
 * erros de CONFIGURAÇÃO (função/tabela ausente, permissão negada), que não são culpa do pagamento e se resolvem
 * com publicação ou ajuste; o item fica visível no painel e, depois de 8 tentativas, "failed".
 * Erros de regra do motor (valor menor, cobrança inexistente, formato inválido) são definitivos.
 */
export function isTransient(err: RpcErr | null | undefined, status?: number): boolean {
  if (!err) return false
  const code = err.code ?? ''
  if (/^(08|40|53|57|58|XX)/.test(code) || code === '55P03' || /^PGRST00\d$/.test(code)) return true
  if (/^PGRST2\d\d$/.test(code) || ['42883', '42P01', '42501', '3F000'].includes(code)) return true  // configuração
  if (!code) return true                       // erro de rede/fetch: o supabase-js não traz código
  return (status ?? 0) >= 500 && !/^(22|23|42|P0)/.test(code)
}

/** Tempo máximo de cada chamada ao Mercado Pago (o MP espera a resposta do webhook em ~22 s). */
const mpTimeout = () => Math.max(Number(Deno.env.get('MP_WEBHOOK_TIMEOUT_MS') ?? 10000) || 10000, 100)
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${what}: tempo esgotado (${ms} ms)`)), ms) })])
    .finally(() => clearTimeout(t))
}
const short = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 300)

type Outcome = { http: number; text: string }

/** Processa um item já tomado da fila (token de posse). Nunca lança: devolve o desfecho e conclui o item. */
async function processClaimed(svc: Svc, dataId: string, token: string, attempts: number, meta: { type: string; action: string | null }): Promise<Outcome> {
  const finish = (outcome: 'done' | 'retry', o: { result?: string; error?: string; eventId?: number; eventKey?: string }) =>
    svc.rpc('service_mp_inbox_finish', { p_token: token, p_outcome: outcome, p_result: o.result ?? null, p_error: o.error ?? null,
      p_event_id: o.eventId ?? null, p_event_key: o.eventKey ?? null })
  const retry = async (error: string, http: number, eventKey?: string): Promise<Outcome> => {
    const f = await finish('retry', { error, eventKey })
    console.warn(`Webhook: falha temporária, item ${f.data?.status === 'failed' ? 'marcado como failed' : 'volta para a fila'} | data.id ${dataId} | ${error}`)
    return { http, text: 'retry scheduled' }
  }

  let payment: Payment & Record<string, unknown>
  try {
    payment = await withTimeout(mp<Payment & Record<string, unknown>>(`/v1/payments/${encodeURIComponent(dataId)}`,
      { signal: AbortSignal.timeout(mpTimeout()) }), mpTimeout() + 500, 'Mercado Pago')
  } catch (e) { return retry(`Mercado Pago: ${short(e instanceof Error ? e.message : e)}`, 502) } // MP também reenvia

  const key = `payment:${payment.id}:${payment.status}`
  const ev = await svc.rpc('service_mp_event_begin', { p_token: token, p_event_key: key,
    p_payload: { type: meta.type, action: meta.action, data_id: dataId, payment: minimal(payment) } })
  if (ev.error) return isTransient(ev.error, ev.status) ? retry(`banco: ${short(ev.error.message)}`, 503, key)
    : (await finish('done', { result: `erro: ${short(ev.error.message)}`, eventKey: key }), { http: 200, text: 'ok' })
  if (ev.data?.stale) return { http: 200, text: 'busy' }
  const eventId = ev.data.id as number
  if (ev.data.processed) { await finish('done', { result: String(ev.data.result ?? 'duplicate'), eventKey: key }); return { http: 200, text: 'duplicate' } }

  // Evento aberto e não concluído numa tentativa anterior (falha temporária ou processamento interrompido): o
  // resultado registrado diz que foi retomado, para não parecer que o efeito já existia antes.
  const label = ev.data.reopened ? `retomado (tentativa ${attempts}): ` : ''
  const done = async (result: string, text = 'ok'): Promise<Outcome> => {
    const f = await finish('done', { result: label + result, eventId, eventKey: key })
    if (f.error) return isTransient(f.error, f.status) ? { http: 503, text: 'retry scheduled' } : { http: 200, text }
    return { http: 200, text }
  }

  // Em sandbox só valem pagamentos de teste: live_mode=false (credenciais TEST-) ou pagamento visto por uma conta
  // de USUÁRIO DE TESTE (credenciais APP_USR- de teste, cujos pagamentos podem vir com live_mode=true).
  // Em produção, pagamento de teste nunca ativa plano.
  // Falha ao consultar a conta (rede, tempo) é temporária: nunca vira "ambiente divergente" definitivo.
  let testPayment = !payment.live_mode
  if (!testPayment && mpEnv() === 'sandbox') {
    try { testPayment = (await withTimeout(mpAccount(), mpTimeout(), 'Mercado Pago (conta)')).test }
    catch (e) { return retry(`Mercado Pago (conta): ${short(e instanceof Error ? e.message : e)}`, 502, key) }
  }
  if ((mpEnv() === 'sandbox') !== testPayment) return done('ambiente divergente (sandbox x produção)', 'env mismatch')
  const status = map[payment.status]
  if (!status || !payment.external_reference) return done(`sem ação (status ${payment.status})`)
  if (payment.currency_id !== 'BRL') return done('moeda inesperada')

  const r = await svc.rpc('service_apply_checkout', { p_checkout: payment.external_reference, p_status: status,
    p_provider_payment_id: String(payment.id), p_amount: payment.transaction_amount, p_raw: minimal(payment) })
  if (r.error && isTransient(r.error, r.status)) return retry(`banco: ${short(r.error.message)}`, 503, key)
  // Erros de regra (cobrança expirada, valor menor) ficam registrados para o MASTER revisar; não reenvia.
  return done(r.error ? `erro: ${r.error.message}` : JSON.stringify(r.data))
}

/**
 * Pega e processa itens vencidos da fila, um por vez (a posse é só do item em processamento), até o limite ou o prazo.
 * Com `resource`, processa só aquele pagamento e dá até 3 voltas (notificação nova durante o processamento).
 */
async function drain(svc: Svc, resource: string | null, limit: number, meta: { type: string; action: string | null }, deadline = Infinity) {
  const outcomes: Outcome[] = []
  const max = resource ? 3 : limit
  while (outcomes.length < max && Date.now() < deadline) {
    const c = await svc.rpc('service_mp_inbox_claim', { p_resource: resource, p_limit: 1, p_lease_seconds: 120 })
    if (c.error) { outcomes.push({ http: isTransient(c.error, c.status) ? 503 : 500, text: 'claim failed' }); break }
    const it = ((c.data ?? []) as { resource_id: string; token: string; attempts: number }[])[0]
    if (!it) break
    outcomes.push(await processClaimed(svc, it.resource_id, it.token, it.attempts, meta))
  }
  return outcomes
}

/** Varredura depois da resposta: no runtime do Supabase usa EdgeRuntime.waitUntil (a resposta não espera por ela). */
function afterResponse(task: () => Promise<unknown>) {
  const p = task().catch((e) => console.error('Varredura da fila falhou:', short(e instanceof Error ? e.message : e)))
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
  if (typeof rt?.waitUntil === 'function') rt.waitUntil(p)
}

/** Compara em tempo constante (reprocessamento protegido pela chave de serviço). */
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })
  const url = new URL(req.url)

  // Reprocessamento da fila (agendador ou operador). Não recebe notificação. Aceita o token próprio
  // MP_REPROCESS_TOKEN (só dispara o reprocessamento; ao menos 32 caracteres) ou a chave de serviço do projeto.
  if (req.headers.get('x-ordena-reprocess') === '1') {
    const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '')
    const own = Deno.env.get('MP_REPROCESS_TOKEN') ?? ''
    const svcKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SECRET_KEY') ?? ''
    const ok = (own.length >= 32 && sameSecret(given, own)) || sameSecret(given, svcKey)
    if (!ok) return new Response('unauthorized', { status: 401 })
    if (!Deno.env.get('MP_ACCESS_TOKEN')) return new Response('not configured', { status: 503 })
    const out = await drain(serviceClient(), null, 20, { type: 'payment', action: 'reprocess' }, Date.now() + 25_000)
    return Response.json({ processed: out.length, retry: out.filter((o) => o.http >= 500).length })
  }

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
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(dataId)) return new Response('ignored', { status: 200 })

  // 1. Recebimento durável. Se nem isso der certo, o Mercado Pago precisa reenviar.
  const svc = serviceClient()
  const rec = await svc.rpc('service_mp_inbox_receive', { p_resource: dataId })
  if (rec.error) { console.error('Falha ao registrar notificação', rec.error.code ?? '', short(rec.error.message)); return new Response('db error', { status: 500 }) }

  // 2. Processamento deste pagamento (se outro processamento já o tem, ele mesmo verá a notificação nova).
  const meta = { type, action: body.action ?? null }
  const outs = await drain(svc, dataId, 1, meta)
  const mine = outs.find((o) => o.http >= 500) ?? outs[0]
  // 3. Recuperação oportunista DEPOIS da resposta: itens vencidos de outras notificações (falhas anteriores).
  afterResponse(() => drain(svc, null, 5, { type: 'payment', action: 'sweep' }, Date.now() + 60_000))

  if (!mine) return new Response('queued', { status: 200 })
  // Falha temporária: o evento está salvo na fila; responder 5xx faz o Mercado Pago reenviar também.
  return new Response(mine.text, { status: mine.http })
})
