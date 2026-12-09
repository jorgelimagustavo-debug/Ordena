// Simulação do fluxo de assinatura com o código REAL das Edge Functions (billing-checkout e mercadopago-webhook),
// rodando em Node com um shim de Deno, um PostgREST mínimo sobre o Postgres local (todas as migrations) e a API do
// Mercado Pago simulada. Não usa segredos nem rede externa. Rodar: npm run test:billing
import crypto from 'node:crypto'
import { sql, lit } from './db.mjs'; import { start, calls, SERVICE_KEY, ANON_KEY } from './rest.mjs'
let fails = 0; const results = []
const check = (n, c, extra = '') => { results.push([c, n]); console.log(c ? '  ✔' : '  ✘', n, extra); if (!c) fails++ }
// ---------- ambiente das funções ----------
const PORT = 54400; await start(PORT)
Object.assign(process.env, { SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, APP_URL: 'https://ordenaapp.com.br', APP_ORIGINS: 'https://ordenaapp.com.br' })
const setMP = (o) => { for (const k of ['MP_ENV', 'MP_ACCESS_TOKEN', 'MP_ALLOW_NON_TEST_TOKEN', 'MP_WEBHOOK_SECRET']) delete process.env[k]; Object.assign(process.env, o) }
const logs = []; const origErr = console.error; console.error = (...a) => logs.push(a.map((x) => x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x)).join(' '))
// ---------- mock da API do Mercado Pago ----------
const mp = { calls: [], payments: new Map(), down: false }
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url
  if (!url.startsWith('https://api.mercadopago.com')) return realFetch(input, init)
  const path = new URL(url).pathname; const auth = new Headers(init.headers).get('authorization')
  mp.calls.push({ path, method: init.method ?? 'GET', token: auth?.replace('Bearer ', ''), body: init.body ? JSON.parse(init.body) : null })
  if (mp.down) return new Response('{"message":"internal"}', { status: 500 })
  if (path === '/checkout/preferences') { const id = 'pref-' + mp.calls.length; return Response.json({ id, init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}`, sandbox_init_point: `https://sandbox.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}` }) }
  if (path === '/users/me') return Response.json(/TESTUSER/.test(auth ?? '') ? { id: 3900000001, site_id: 'MLB', tags: ['test_user', 'normal'] } : { id: 1000000001, site_id: 'MLB', tags: ['normal'] })
  const m = /^\/v1\/payments\/(\w+)$/.exec(path); if (m && mp.payments.has(m[1])) return Response.json(mp.payments.get(m[1]))
  return new Response('{"message":"not found"}', { status: 404 })
}
// ---------- carrega o código REAL das Edge Functions ----------
const handlers = {}; let current = null
globalThis.Deno = { env: { get: (k) => process.env[k] }, serve: (h) => { handlers[current] = h } }
const F = new URL('../../supabase/functions', import.meta.url).pathname
current = 'checkout'; await import(`${F}/billing-checkout/index.ts`)
current = 'webhook'; await import(`${F}/mercadopago-webhook/index.ts`)
const invokeCheckout = async (uid, body) => { const r = await handlers.checkout(new Request('http://fn/billing-checkout', { method: 'POST', headers: { authorization: `user:${uid}`, 'content-type': 'application/json', origin: 'https://ordenaapp.com.br' }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() } }
const SECRET = crypto.randomBytes(24).toString('hex')
const sign = (dataId, { secret = SECRET, ts = Math.floor(Date.now() / 1000), rid = crypto.randomUUID() } = {}) => { const v1 = crypto.createHmac('sha256', secret).update(`id:${dataId};request-id:${rid};ts:${ts};`).digest('hex'); return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid } }
const webhook = async (dataId, headers = sign(dataId), type = 'payment') => { const r = await handlers.webhook(new Request(`http://fn/mercadopago-webhook?data.id=${dataId}&type=${type}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ type, action: 'payment.updated', data: { id: dataId } }) })); return { status: r.status, text: await r.text() } }
const PII = { payer: { email: 'comprador.qa@example.com', first_name: 'Joana', last_name: 'Pagadora', identification: { type: 'CPF', number: '12345678909' }, phone: { number: '41988887777' } }, additional_info: { ip_address: '200.100.50.25' }, card: { cardholder: { name: 'JOANA PAGADORA' }, last_four_digits: '4242' } }
const payment = (id, checkout, o = {}) => mp.payments.set(String(id), { id, status: 'approved', status_detail: 'accredited', external_reference: checkout, transaction_amount: Number(prices.pro.m), currency_id: 'BRL', live_mode: false, date_approved: new Date().toISOString(), payment_method_id: 'master', payment_type_id: 'credit_card', ...PII, ...o })
const hasPII = (s) => /comprador\.qa@example\.com|Joana|Pagadora|12345678909|41988887777|200\.100\.50\.25|JOANA/.test(s)
// ---------- trava: só o banco local descartável do test:db (nunca dados reais nem a loja morge) ----------
if (sql(`select current_database()`) !== 'ordena_test' || sql(`select count(*) from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7'`) !== 0) {
  console.error('ABORTADO: test:billing só roda no banco local descartável (dados reais detectados)'); process.exit(2)
}
// ---------- dados: loja de QA no banco local ----------
const owner = sql(`with u as (insert into auth.users(email) values ('qa.dono.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
const att = sql(`with u as (insert into auth.users(email) values ('qa.atend.' || gen_random_uuid() || '@ordena.test') returning id, email) select jsonb_build_object('id', id, 'email', email) from u`)
const other = sql(`with u as (insert into auth.users(email) values ('qa.outro.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
const slug = 'qa-mp-' + crypto.randomBytes(3).toString('hex')
const T = sql(`select private.provision_tenant('QA MP', ${lit(slug)}, ${lit(owner)}, 'basic', '41999990000', false)`)
const T2 = sql(`select private.provision_tenant('QA MP 2', ${lit(slug + '-b')}, ${lit(other)}, 'basic', '41999990001', false)`)
sql(`select public.add_member(${lit(T)}, ${lit(att.email)}, (select id from public.roles where tenant_id = ${lit(T)} and key = 'attendant'), 'Atendente')`, { role: 'authenticated', uid: owner })
const plan = (code) => sql(`select id from public.plans where code = ${lit(code)}`)
const sub = () => sql(`select jsonb_build_object('status', s.status, 'plano', p.code, 'preco', s.contracted_price, 'ciclo', s.billing_cycle, 'trial_h', round(extract(epoch from s.trial_ends_at - s.created_at)/3600), 'fim', s.current_period_end) from public.subscriptions s join public.plans p on p.id = s.plan_id where s.tenant_id = ${lit(T)} and s.is_current`)
const ent = (uid = owner) => sql(`select jsonb_build_object('crm', (e->'crm'->>'enabled')::boolean, 'max_products', e->'max_products'->>'limit_value') from (select jsonb_object_agg(x.feature_key, to_jsonb(x)) e from public.get_my_entitlements(${lit(T)}) x) z`, { role: 'authenticated', uid })
const userRpc = (q, uid = owner) => sql(`select to_jsonb(${q})`, { role: 'authenticated', uid })
const prices = sql(`select jsonb_object_agg(p.code, jsonb_build_object('m', private.version_price(v.id,'monthly')::numeric(12,2), 'y', private.version_price(v.id,'yearly')::numeric(12,2), 'trial', v.trial_days)) from public.plans p join public.plan_versions v on v.id = p.current_version_id`)
console.log('preços no banco local (versão vigente):', JSON.stringify(prices))

console.log('\n== 1. Período de avaliação (3 dias)')
let s = sub(); check('loja nova começa em teste (trialing) no BASIC', s.status === 'trialing' && s.plano === 'basic')
check('teste dura 3 dias (72 h)', s.trial_h === 72, `(${s.trial_h} h)`)
const qTrial = userRpc(`public.quote_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'monthly')`)
check('durante o teste, escolher PRO não cobra (trial_change, R$ 0)', qTrial.kind === 'trial_change' && Number(qTrial.amount) === 0)
sql(`update public.subscriptions set trial_ends_at = now() - interval '1 minute' where tenant_id = ${lit(T)} and is_current`); sql(`select private.process_subscriptions(${lit(T)})`)
check('fim do teste → expired e recursos bloqueados', sub().status === 'expired' && ent().max_products === '0', JSON.stringify(ent()))

console.log('\n== 2. Cobrança calculada no servidor')
const q = userRpc(`public.quote_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'monthly')`)
check('cotação PRO mensal = preço do banco', Number(q.amount) === Number(prices.pro.m), `R$ ${q.amount}`)
const qy = userRpc(`public.quote_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'yearly')`)
check('cotação PRO anual = preço anual do banco', Number(qy.amount) === Number(prices.pro.y), `R$ ${qy.amount}`)
let fail = null; try { sql(`insert into public.billing_checkouts(tenant_id, kind, plan_version_id, billing_cycle, amount, provider) values (${lit(T)}, 'new', (select current_version_id from public.plans where code='master'), 'monthly', 1, 'mercadopago')`, { role: 'authenticated', uid: owner }) } catch (e) { fail = e.code }
check('lojista não cria cobrança com valor próprio (insert direto bloqueado)', fail === '42501', fail)
fail = null; try { userRpc(`public.request_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'monthly')`, att.id) } catch (e) { fail = e.code }
check('atendente não pode contratar plano', fail === '42501', fail)
const req1 = userRpc(`public.request_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'monthly')`)
check('request_plan_change cria cobrança pendente do Mercado Pago', req1.requires_payment && req1.provider === 'mercadopago' && Number(req1.amount) === Number(prices.pro.m))
check('nada liberado antes do pagamento', sub().status === 'expired' && ent().crm === false)
const CK = req1.checkout_id

console.log('\n== 3. billing-checkout: leitura de MP_ENV / MP_ACCESS_TOKEN / MP_ALLOW_NON_TEST_TOKEN')
const before = () => mp.calls.length
setMP({ MP_ACCESS_TOKEN: 'APP_USR-123-fake' }); let n = before(); logs.length = 0
let r = await invokeCheckout(owner, { checkout_id: CK })
check('MP_ENV ausente = sandbox; token APP_USR- sem liberação → bloqueado (500) sem chamar o MP', r.status === 500 && mp.calls.length === n && logs.some((l) => /exige um access token de teste/.test(l)), JSON.stringify(r.body))
setMP({}); r = await invokeCheckout(owner, { checkout_id: CK })
check('MP_ACCESS_TOKEN ausente → 500 "Variável de ambiente ausente"', r.status === 500 && logs.some((l) => /ausente: MP_ACCESS_TOKEN/.test(l)))
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'APP_USR-123-fake', MP_ALLOW_NON_TEST_TOKEN: '1' })
r = await invokeCheckout(att.id, { checkout_id: CK }); check('atendente (sem subscription.manage) → negado (403/404)', [403, 404].includes(r.status), `${r.status} ${JSON.stringify(r.body)}`)
r = await invokeCheckout(other, { checkout_id: CK }); check('dono de outra loja → 404 (RLS esconde a cobrança)', r.status === 404)
r = await invokeCheckout(owner, {}); check('sem checkout_id → 400', r.status === 400)
n = before(); logs.length = 0; r = await invokeCheckout(owner, { checkout_id: CK })
check('sandbox + APP_USR- de conta REAL (mesmo com MP_ALLOW_NON_TEST_TOKEN=1) → recusado, nenhuma preferência criada', r.status === 500 && !mp.calls.slice(n).some((c) => c.path === '/checkout/preferences') && logs.some((l) => /conta real/.test(l)))
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'APP_USR-TESTUSER-fake', MP_ALLOW_NON_TEST_TOKEN: '1' })
n = before(); r = await invokeCheckout(owner, { checkout_id: CK, amount: 1, unit_price: 1 })
const pref = mp.calls.filter((c) => c.path === '/checkout/preferences').at(-1)
check('sandbox + APP_USR- de USUÁRIO DE TESTE → link init_point (não o sandbox_init_point)', r.status === 200 && r.body.url.startsWith('https://www.mercadopago.com.br/'), r.body.url)
check('preço enviado ao MP vem do banco (valor do navegador ignorado)', pref.body.items[0].unit_price === Number(prices.pro.m), `unit_price ${pref.body.items[0].unit_price}`)
check('preferência: external_reference = id da cobrança, webhook e retorno corretos', pref.body.external_reference === CK && pref.body.notification_url === `${process.env.SUPABASE_URL}/functions/v1/mercadopago-webhook` && pref.body.back_urls.success === `https://ordenaapp.com.br/app/${slug}/assinatura?retorno=mp`)
check('preferência sem dados pessoais (só ids)', !JSON.stringify(pref.body).match(/@|payer/), JSON.stringify(pref.body.metadata))
n = before(); r = await invokeCheckout(owner, { checkout_id: CK }); check('segunda chamada reaproveita o link (não cria outra preferência)', !mp.calls.slice(n).some((c) => c.path === '/checkout/preferences') && r.status === 200)
// variações de ambiente em cobranças novas (cada request_plan_change cancela a anterior)
const newCk = () => userRpc(`public.request_plan_change(${lit(T)}, ${lit(plan('pro'))}, 'monthly')`).checkout_id
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake' }); r = await invokeCheckout(owner, { checkout_id: newCk() })
check('sandbox + TEST- → link do sandbox', r.status === 200 && r.body.url.includes('sandbox.mercadopago'))
setMP({ MP_ENV: 'production', MP_ACCESS_TOKEN: 'APP_USR-123-fake' }); r = await invokeCheckout(owner, { checkout_id: newCk() })
check('production + APP_USR- → link de produção (init_point) — só no mock', r.status === 200 && r.body.url.startsWith('https://www.mercadopago.com.br/'))
// cobrança final para o webhook, em sandbox
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
const CK2 = newCk(); r = await invokeCheckout(owner, { checkout_id: CK2 })
check('cobrança anterior pendente é cancelada ao pedir nova', sql(`select status from public.billing_checkouts where id = ${lit(CK)}`) === 'cancelled')

console.log('\n== 4. Webhook: validação de assinatura e ambiente')
payment(9001, CK2)
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake' }); let w = await webhook('9001'); check('sem MP_WEBHOOK_SECRET → 503 (MP reenvia depois)', w.status === 503)
setMP({ MP_ENV: 'sandbox', MP_WEBHOOK_SECRET: SECRET }); w = await webhook('9001'); check('sem MP_ACCESS_TOKEN → 503', w.status === 503)
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
n = before(); w = await webhook('9001', {}); check('sem x-signature → 401, sem consultar o MP', w.status === 401 && mp.calls.length === n)
w = await webhook('9001', sign('9001', { secret: 'outro-segredo' })); check('assinatura com segredo errado → 401', w.status === 401)
w = await webhook('9001', sign('9002')); check('assinatura de outro pagamento (id trocado) → 401', w.status === 401)
w = await webhook('9001', sign('9001', { ts: Math.floor(Date.now() / 1000) - 2 * 86400 })); check('assinatura antiga (> 24 h, replay) → 401', w.status === 401)
w = await webhook('9001', sign('9001'), 'merchant_order'); check('evento que não é pagamento → ignorado (200)', w.status === 200 && w.text === 'ignored')
{ const out = []; const ol = console.log; console.log = (...a) => out.push(a.join(' '))
  const n0 = mp.calls.length
  const ok = await webhook('123456', sign('123456'), 'subscription_preapproval')
  const bad = await webhook('123456', sign('123456', { secret: 'outro-segredo' }), 'subscription_preapproval')
  console.log = ol
  check('simulador (tipo ignorado) com assinatura certa → 200 e log "assinatura válida"', ok.status === 200 && out.some((l) => /tipo subscription_preapproval\): assinatura válida/.test(l)))
  check('simulador com segredo errado → 200 ignorado, log "assinatura inválida", sem consultar o MP', bad.status === 200 && out.some((l) => /assinatura inválida — HMAC divergente/.test(l)) && mp.calls.length === n0) }
{ const out = []; const ol = console.log; console.log = (...a) => out.push(a.join(' '))
  const prev = process.env.MP_WEBHOOK_SECRET; process.env.MP_WEBHOOK_SECRET = ` ${SECRET}\n`
  await webhook('123457', sign('123457'), 'subscription_preapproval')
  process.env.MP_WEBHOOK_SECRET = prev; console.log = ol
  check('segredo colado com espaço/quebra de linha ainda valida', out.some((l) => /assinatura válida/.test(l)))
  check('log de diagnóstico nunca contém o segredo', !out.join(' ').includes(SECRET)) }
check('ainda nada liberado', sub().status === 'expired' && ent().crm === false)

console.log('\n== 5. Webhook: cenários de pagamento')
payment(9101, CK2, { status: 'approved', live_mode: true }); w = await webhook('9101')
check('pagamento real (live_mode) com MP_ENV=sandbox → não ativa', w.text === 'env mismatch' && sub().status === 'expired')
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'APP_USR-TESTUSER-fake', MP_ALLOW_NON_TEST_TOKEN: '1', MP_WEBHOOK_SECRET: SECRET })
payment(9110, CK2, { status: 'in_process', live_mode: true }); w = await webhook('9110')
check('sandbox + conta de teste: pagamento com live_mode=true é aceito como teste', !/ambiente divergente/.test(JSON.stringify(sql(`select result from public.payment_webhook_events where event_key = 'payment:9110:in_process'`))))
setMP({ MP_ENV: 'production', MP_ACCESS_TOKEN: 'APP_USR-TESTUSER-fake', MP_WEBHOOK_SECRET: SECRET })
payment(9111, CK2, { status: 'approved', live_mode: false }); w = await webhook('9111')
check('produção: pagamento de teste (live_mode=false) nunca ativa', w.text === 'env mismatch' && sub().status === 'expired')
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
payment(9102, CK2, { status: 'approved', currency_id: 'USD' }); w = await webhook('9102'); check('moeda diferente de BRL → não ativa', sub().status === 'expired')
payment(9103, CK2, { status: 'approved', transaction_amount: 10 }); w = await webhook('9103')
check('valor pago menor que o devido → não ativa, erro registrado', sub().status === 'expired' && /inferior ao devido/.test(sql(`select result from public.payment_webhook_events where event_key = 'payment:9103:approved'`)))
payment(9104, CK2, { status: 'in_process' }); w = await webhook('9104'); check('pagamento em análise → sem ação', sub().status === 'expired' && sql(`select status from public.billing_checkouts where id = ${lit(CK2)}`) === 'pending')
payment(9105, CK2, { status: 'rejected', status_detail: 'cc_rejected_other_reason' }); w = await webhook('9105')
check('pagamento RECUSADO → cobrança "rejected", plano não ativa', sql(`select status from public.billing_checkouts where id = ${lit(CK2)}`) === 'rejected' && sub().status === 'expired' && ent().crm === false)
payment(9107, CK2, { status: 'approved' }); w = await webhook('9107')
const r9107 = sql(`select result from public.payment_webhook_events where event_key = 'payment:9107:approved'`)
check('recusado e depois APROVADO no mesmo link → ativa o plano', sub().status === 'active' && sub().plano === 'pro' && /"accepted_after":"rejected"/.test(JSON.stringify(r9107)), JSON.stringify(r9107))
// volta a loja para "expirada" para os cenários seguintes desta seção
sql(`update public.subscriptions set status = 'expired' where tenant_id = ${lit(T)} and is_current`)
mp.down = true; w = await webhook('9106', sign('9106')); mp.down = false; check('MP fora do ar → 502 (MP reenvia)', w.status === 502)
// nova tentativa de pagamento, agora aprovada
const CK3 = newCk(); await invokeCheckout(owner, { checkout_id: CK3 })
payment(9200, CK3); logs.length = 0; w = await webhook('9200')
s = sub(); const e1 = ent()
check('pagamento APROVADO e validado → plano PRO ativo', w.status === 200 && s.status === 'active' && s.plano === 'pro' && Number(s.preco) === Number(prices.pro.m), JSON.stringify(s))
check('recursos do PRO liberados no painel (CRM, 300 produtos)', e1.crm === true && e1.max_products === '300', JSON.stringify(e1))
check('período de 1 mês a partir da aprovação', Math.abs(new Date(s.fim) - Date.now() - 30.5 * 86400e3) < 2 * 86400e3, s.fim)
w = await webhook('9200'); check('mesmo aviso reenviado → "duplicate", nada aplicado duas vezes', w.text === 'duplicate' && sql(`select count(*) from public.subscriptions where tenant_id = ${lit(T)} and status = 'active'`) === 1)
payment(9201, CK3, { status: 'approved' }); w = await webhook('9201'); const res9201 = sql(`select result from public.payment_webhook_events where event_key = 'payment:9201:approved'`); check('outro pagamento para a mesma cobrança → already_applied', /already_applied/.test(JSON.stringify(res9201)), `${w.status} ${w.text} ${JSON.stringify(res9201)}`)

console.log('\n== 6. Ausência de PII')
const ev = JSON.stringify(sql(`select jsonb_agg(payload) from public.payment_webhook_events`)), raw = JSON.stringify(sql(`select jsonb_agg(raw) from public.billing_checkouts where tenant_id = ${lit(T)}`))
check('payment_webhook_events.payload sem nome, e-mail, CPF, telefone, IP ou titular do cartão', !hasPII(ev))
check('billing_checkouts.raw sem dados pessoais', !hasPII(raw))
const subEv = JSON.stringify(sql(`select jsonb_agg(payload) from public.subscription_events where tenant_id = ${lit(T)}`)); check('subscription_events sem dados pessoais', !hasPII(subEv))
check('payload guarda o necessário para conciliar (id, status, valor, referência)', ev.includes(`"transaction_amount":${Number(prices.pro.m)}`) && /"external_reference"/.test(ev))
const allLogs = logs.join('\n'); check('logs das funções sem PII', !hasPII(allLogs), `(${logs.length} linhas de erro)`)

console.log('\n== 7. Ativação só pelo webhook validado')
const CK4 = userRpc(`public.request_plan_change(${lit(T)}, ${lit(plan('master'))}, 'monthly')`).checkout_id
const tries = { 'service_apply_checkout pelo lojista': `public.service_apply_checkout(${lit(CK4)}, 'approved', 'x', 999, '{}'::jsonb)`, 'sim_approve_checkout pelo lojista (loja real)': `public.sim_approve_checkout(${lit(CK4)})`, 'admin_approve_checkout pelo lojista': `public.admin_approve_checkout(${lit(CK4)}, 'teste')` }
for (const [k, q] of Object.entries(tries)) { let c = 'EXECUTOU'; try { userRpc(q) } catch (e) { c = e.code } check(`${k} → negado`, c === '42501' || c === '42883', c) }
const upd = (q) => { try { return sql(`with x as (${q} returning 1) select count(*) from x`, { role: 'authenticated', uid: owner }) } catch (e) { return e.code } }
check('lojista não marca cobrança como aprovada (UPDATE)', [0, '42501'].includes(upd(`update public.billing_checkouts set status = 'approved' where id = ${lit(CK4)}`)))
check('lojista não troca o plano da assinatura (UPDATE)', [0, '42501'].includes(upd(`update public.subscriptions set plan_version_id = (select current_version_id from public.plans where code = 'master') where tenant_id = ${lit(T)}`)))
check('lojista não insere evento de webhook', [0, '42501'].includes(upd(`insert into public.payment_webhook_events(provider, event_key, payload) values ('mercadopago', 'fake', '{}')`)))
check('plano continua PRO (upgrade para MASTER aguardando pagamento)', sub().plano === 'pro' && sql(`select status from public.billing_checkouts where id = ${lit(CK4)}`) === 'pending')
const up = userRpc(`public.quote_plan_change(${lit(T)}, ${lit(plan('master'))}, 'monthly')`)
check('upgrade com crédito proporcional calculado no servidor', up.kind === 'upgrade' && Number(up.credit) > 0 && Number(up.amount) < Number(prices.master.m), `crédito R$ ${up.credit}, a pagar R$ ${up.amount}`)

console.log('\n== 8. Pagamento aprovado depois de recusa, expiração ou substituição (webhook ponta a ponta)')
setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
let pid = 9500
const fresh = () => {
  const o = sql(`with u as (insert into auth.users(email) values ('qa.late.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
  const t = sql(`select private.provision_tenant('QA Late', 'qa-late-' || substr(md5(random()::text), 1, 6), ${lit(o)}, 'basic', '41999990000', false)`)
  sql(`update public.subscriptions set trial_ends_at = now() - interval '1 minute' where tenant_id = ${lit(t)} and is_current`); sql(`select private.process_subscriptions(${lit(t)})`)
  const st = () => sql(`select jsonb_build_object('status', s.status, 'plano', p.code, 'ciclo', s.billing_cycle) from public.subscriptions s join public.plans p on p.id = s.plan_id where s.tenant_id = ${lit(t)} and s.is_current`)
  const ask = (code, cycle = 'monthly') => sql(`select to_jsonb(public.request_plan_change(${lit(t)}, (select id from public.plans where code = ${lit(code)}), ${lit(cycle)}))`, { role: 'authenticated', uid: o })
  const ck = (id) => sql(`select status from public.billing_checkouts where id = ${lit(id)}`)
  const amount = (id) => Number(sql(`select amount from public.billing_checkouts where id = ${lit(id)}`))
  const ent = () => sql(`select jsonb_build_object('crm', (e->'crm'->>'enabled')::boolean, 'max_products', e->'max_products'->>'limit_value') from (select jsonb_object_agg(x.feature_key, to_jsonb(x)) e from public.get_my_entitlements(${lit(t)}) x) z`, { role: 'authenticated', uid: o })
  return { o, t, st, ask, ck, amount, ent }
}
const pay = async (checkout, o = {}) => { const id = String(++pid); payment(id, checkout, { transaction_amount: o.amount, ...o }); const w = await webhook(id); return { id, w, result: sql(`select result from public.payment_webhook_events where event_key = ${lit(`payment:${id}:${o.status ?? 'approved'}`)}`) } }

// 8a recusado → aprovado no mesmo link (fluxo completo pela função billing-checkout)
let L = fresh(); let c = L.ask('pro'); await invokeCheckout(L.o, { checkout_id: c.checkout_id })
let p1 = await pay(c.checkout_id, { status: 'rejected', amount: L.amount(c.checkout_id) })
check('8a recusado: cobrança "rejected", nada liberado', L.ck(c.checkout_id) === 'rejected' && L.ent().crm === false)
let p2 = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
check('8a aprovado depois no mesmo link: PRO ativo e recursos liberados', L.st().status === 'active' && L.st().plano === 'pro' && L.ent().crm === true, JSON.stringify(p2.result))
let w2 = await webhook(p2.id); check('8a aviso repetido: duplicate, uma única assinatura ativa', w2.text === 'duplicate' && sql(`select count(*) from public.subscriptions where tenant_id = ${lit(L.t)} and status = 'active'`) === 1)
let p3 = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
check('8a segundo pagamento na mesma cobrança: já aplicado, marcado para revisão (estorno)', p3.result.status === 'already_applied' && p3.result.needs_review === true)

// 8b travas mantidas em cobrança recusada
L = fresh(); c = L.ask('pro'); await pay(c.checkout_id, { status: 'rejected', amount: L.amount(c.checkout_id) })
await pay(c.checkout_id, { amount: 1 }); check('8b recusada + valor menor: não ativa', L.st().status === 'expired' && L.ck(c.checkout_id) === 'rejected')
await pay(c.checkout_id, { amount: L.amount(c.checkout_id), currency_id: 'USD' }); check('8b recusada + moeda USD: não ativa', L.st().status === 'expired')
await pay(c.checkout_id, { amount: L.amount(c.checkout_id), live_mode: true }); check('8b recusada + pagamento real em sandbox: não ativa', L.st().status === 'expired')
await pay(c.checkout_id, { amount: L.amount(c.checkout_id), status: 'in_process' }); check('8b recusada + pagamento em análise: não ativa', L.st().status === 'expired' && L.ck(c.checkout_id) === 'rejected')
let wBad = await webhook('9999', sign('9998')); check('8b assinatura inválida continua 401', wBad.status === 401)

// 8c link com mais de 3 dias
L = fresh(); c = L.ask('pro'); await invokeCheckout(L.o, { checkout_id: c.checkout_id })
sql(`update public.billing_checkouts set created_at = now() - interval '4 days' where id = ${lit(c.checkout_id)}`); sql(`select private.process_subscriptions(${lit(L.t)})`)
check('8c cobrança com mais de 3 dias fica "expired"', L.ck(c.checkout_id) === 'expired')
let p4 = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
check('8c pagamento aprovado no link antigo: ativa', L.st().status === 'active' && L.st().plano === 'pro' && p4.result.accepted_after === 'expired', JSON.stringify(p4.result))

// 8d pedido substituído pago (o novo ainda pendente)
L = fresh(); const cA = L.ask('pro'); const cB = L.ask('master')
check('8d pedido antigo fica cancelado ao pedir outro', L.ck(cA.checkout_id) === 'cancelled' && L.ck(cB.checkout_id) === 'pending')
await pay(cA.checkout_id, { amount: L.amount(cA.checkout_id) })
check('8d antigo pago: ativa o plano pago (PRO) e cancela o pendente (sem cobrança em dobro)', L.st().plano === 'pro' && L.st().status === 'active' && L.ck(cB.checkout_id) === 'cancelled')
let p5 = await pay(cB.checkout_id, { amount: L.amount(cB.checkout_id) })
check('8d o outro link pago depois: revisão, assinatura intacta', p5.result.status === 'needs_review' && L.st().plano === 'pro', JSON.stringify(p5.result))

// 8e o novo é pago primeiro e o antigo depois
L = fresh(); const cC = L.ask('pro'); const cD = L.ask('master')
await pay(cD.checkout_id, { amount: L.amount(cD.checkout_id) }); check('8e novo pedido pago: MASTER ativo', L.st().plano === 'master')
let p6 = await pay(cC.checkout_id, { amount: L.amount(cC.checkout_id) })
check('8e antigo pago depois: revisão, MASTER não é trocado por PRO', p6.result.status === 'needs_review' && L.st().plano === 'master' && L.ck(cC.checkout_id) === 'cancelled')

// 8f travas de autoaprovação continuam
for (const [k, q] of Object.entries({ 'service_apply_checkout': `public.service_apply_checkout(${lit(cC.checkout_id)}, 'approved', 'x', 99999, '{}'::jsonb)`, 'private.apply_checkout_approved': `private.apply_checkout_approved(${lit(cC.checkout_id)}, 'x', 99999, '{}'::jsonb)`, 'sim_approve_checkout': `public.sim_approve_checkout(${lit(cC.checkout_id)})` })) {
  let code = 'EXECUTOU'; try { sql(`select to_jsonb(${q})`, { role: 'authenticated', uid: L.o }) } catch (e) { code = e.code } check(`8f lojista não reabre cobrança via ${k}`, code === '42501', code) }

// 8g LGPD
const ev8 = JSON.stringify(sql(`select jsonb_agg(payload) from public.payment_webhook_events`)) + JSON.stringify(sql(`select jsonb_agg(raw) from public.billing_checkouts`)) + JSON.stringify(sql(`select jsonb_agg(payload) from public.subscription_events`))
check('8g eventos, cobranças e histórico sem PII após os novos cenários', !hasPII(ev8))
check('8g logs das funções sem PII', !hasPII(logs.join('\n')))

console.log('\n== 9. Assinar durante o teste e crédito excedente (migration 0021, webhook ponta a ponta)')
{
  setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
  const o = sql(`with u as (insert into auth.users(email) values ('qa.trial.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
  const t = sql(`select private.provision_tenant('QA Trial', 'qa-trial-' || substr(md5(random()::text), 1, 6), ${lit(o)}, 'basic', '41999990000', false)`)
  const st = () => sql(`select jsonb_build_object('status', s.status, 'plano', p.code, 'inicio', s.current_period_start, 'fim', s.current_period_end) from public.subscriptions s join public.plans p on p.id = s.plan_id where s.tenant_id = ${lit(t)} and s.is_current`)
  const trialEnd = sql(`select to_jsonb(trial_ends_at) from public.subscriptions where tenant_id = ${lit(t)} and is_current`)
  const q = userRpc(`public.quote_plan_change(${lit(t)}, ${lit(plan('pro'))}, 'monthly', true)`, o)
  check('9 cotação "assinar agora" no teste: preço cheio, decomposição e início no fim do teste',
    q.kind === 'trial_conversion' && Number(q.amount) === Number(prices.pro.m) && Number(q.breakdown.final_price) === Number(prices.pro.m)
    && new Date(q.effective_at).getTime() === new Date(trialEnd).getTime(), JSON.stringify(q))
  const r = userRpc(`public.request_plan_change(${lit(t)}, ${lit(plan('pro'))}, 'monthly', true, ${Number(q.amount)})`, o)
  const n0 = before(); const inv = await invokeCheckout(o, { checkout_id: r.checkout_id })
  const pref9 = mp.calls.slice(n0).filter((c) => c.path === '/checkout/preferences').at(-1)
  check('9 valor enviado ao Mercado Pago = valor confirmado na tela', inv.status === 200 && pref9?.body.items[0].unit_price === Number(q.amount), JSON.stringify(pref9?.body.items))
  check('9 antes do pagamento: continua em teste', st().status === 'trialing')
  await pay(r.checkout_id, { amount: Number(q.amount) })
  const s9 = st()
  check('9 pago no teste: PRO ativo, período começa no fim do teste (dias grátis preservados)',
    s9.status === 'active' && s9.plano === 'pro' && new Date(s9.inicio).getTime() === new Date(trialEnd).getTime(), JSON.stringify(s9))
  // PRO anual recém-pago → MASTER mensal: sobra do crédito vira dias extras, sem cobrança
  sql(`update public.subscriptions set billing_cycle = 'yearly', contracted_price = ${Number(prices.pro.y)}, current_period_start = now() - interval '1 day', current_period_end = now() + interval '364 days' where tenant_id = ${lit(t)} and is_current`)
  const qm = userRpc(`public.quote_plan_change(${lit(t)}, ${lit(plan('master'))}, 'monthly')`, o)
  check('9 crédito maior que o preço: R$ 0 agora e dias de bônus', qm.kind === 'upgrade' && Number(qm.amount) === 0 && qm.bonus_days > 100, JSON.stringify({ credit: qm.credit, bonus: qm.bonus_days }))
  const n1 = before(); const rm = userRpc(`public.request_plan_change(${lit(t)}, ${lit(plan('master'))}, 'monthly', false, 0)`, o)
  const sm = st(); const days = (new Date(sm.fim) - Date.now()) / 86400e3
  check('9 aplicado sem passar pelo Mercado Pago, período = 1 mês + bônus', rm.applied && sm.plano === 'master' && mp.calls.length === n1 && days > 28 + qm.bonus_days - 1 && days < 31 + qm.bonus_days + 1, `${days.toFixed(1)} dias`)
}

console.log(`\n${results.filter((x) => x[0]).length}/${results.length} verificações aprovadas`)
// limpeza do banco local
sql(`delete from public.payment_webhook_events where event_key like 'payment:9%'`); sql(`delete from public.tenants where owner_user_id in (select id from auth.users where email like 'qa.%@ordena.test')`); sql(`delete from auth.users where email like 'qa.%@ordena.test'`)
console.error = origErr; process.exit(fails ? 1 : 0)
