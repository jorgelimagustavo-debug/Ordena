// Simulação do fluxo de assinatura com o código REAL das Edge Functions (billing-checkout e mercadopago-webhook),
// rodando em Node com um shim de Deno, um PostgREST mínimo sobre o Postgres local (todas as migrations) e a API do
// Mercado Pago simulada. Não usa segredos nem rede externa. Rodar: npm run test:billing
import crypto from 'node:crypto'
import { sql, lit } from './db.mjs'; import { start, SERVICE_KEY, ANON_KEY, faults } from './rest.mjs'
let fails = 0; const results = []
const check = (n, c, extra = '') => { results.push([c, n]); console.log(c ? '  ✔' : '  ✘', n, extra); if (!c) fails++ }
// ---------- ambiente das funções ----------
const PORT = 54400; await start(PORT)
Object.assign(process.env, { SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, APP_URL: 'https://ordenaapp.com.br', APP_ORIGINS: 'https://ordenaapp.com.br' })
const setMP = (o) => { for (const k of ['MP_ENV', 'MP_ACCESS_TOKEN', 'MP_ALLOW_NON_TEST_TOKEN', 'MP_WEBHOOK_SECRET']) delete process.env[k]; Object.assign(process.env, o) }
const logs = []; const origErr = console.error; console.error = (...a) => logs.push(a.map((x) => x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x)).join(' '))
// ---------- mock da API do Mercado Pago ----------
const mp = { calls: [], payments: new Map(), down: false, hang: false, meDown: false }
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url
  if (!url.startsWith('https://api.mercadopago.com')) return realFetch(input, init)
  const path = new URL(url).pathname; const auth = new Headers(init.headers).get('authorization')
  mp.calls.push({ path, method: init.method ?? 'GET', token: auth?.replace('Bearer ', ''), body: init.body ? JSON.parse(init.body) : null })
  if (mp.down) return new Response('{"message":"internal"}', { status: 500 })
  if (mp.hang) return new Promise((_, rej) => { const s = init.signal; if (s) s.addEventListener('abort', () => rej(s.reason ?? new Error('aborted')), { once: true }) })
  if (mp.meDown && path === '/users/me') return new Response('{"message":"internal"}', { status: 500 })
  if (path === '/checkout/preferences') { const id = 'pref-' + mp.calls.length; return Response.json({ id, init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}`, sandbox_init_point: `https://sandbox.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}` }) }
  if (path === '/users/me') return Response.json(/TESTUSER/.test(auth ?? '') ? { id: 3900000001, site_id: 'MLB', tags: ['test_user', 'normal'] } : { id: 1000000001, site_id: 'MLB', tags: ['normal'] })
  const m = /^\/v1\/payments\/(\w+)$/.exec(path); if (m && mp.payments.has(m[1])) return Response.json(mp.payments.get(m[1]))
  return new Response('{"message":"not found"}', { status: 404 })
}
// ---------- carrega o código REAL das Edge Functions ----------
const handlers = {}; let current = null
// EdgeRuntime.waitUntil do Supabase: a varredura roda depois da resposta. O helper webhook() espera por ela (testes
// determinísticos), menos quando o teste quer conferir a resposta ANTES da varredura.
const bg = []; globalThis.EdgeRuntime = { waitUntil: (p) => { bg.push(p) } }
const settle = async () => { while (bg.length) await bg.shift() }
globalThis.Deno = { env: { get: (k) => process.env[k] }, serve: (h) => { handlers[current] = h } }
const F = new URL('../../supabase/functions', import.meta.url).pathname
current = 'checkout'; await import(`${F}/billing-checkout/index.ts`)
current = 'webhook'; await import(`${F}/mercadopago-webhook/index.ts`)
const invokeCheckout = async (uid, body) => { const r = await handlers.checkout(new Request('http://fn/billing-checkout', { method: 'POST', headers: { authorization: `user:${uid}`, 'content-type': 'application/json', origin: 'https://ordenaapp.com.br' }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() } }
const SECRET = crypto.randomBytes(24).toString('hex')
const sign = (dataId, { secret = SECRET, ts = Math.floor(Date.now() / 1000), rid = crypto.randomUUID() } = {}) => { const v1 = crypto.createHmac('sha256', secret).update(`id:${dataId};request-id:${rid};ts:${ts};`).digest('hex'); return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid } }
const webhook = async (dataId, headers = sign(dataId), type = 'payment', { noSettle = false } = {}) => { const r = await handlers.webhook(new Request(`http://fn/mercadopago-webhook?data.id=${dataId}&type=${type}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ type, action: 'payment.updated', data: { id: dataId } }) })); const out = { status: r.status, text: await r.text() }; if (!noSettle) await settle(); return out }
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
sql(`select private.provision_tenant('QA MP 2', ${lit(slug + '-b')}, ${lit(other)}, 'basic', '41999990001', false)`)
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
await pay(c.checkout_id, { status: 'rejected', amount: L.amount(c.checkout_id) })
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

console.log('\n== 10. Estorno, chargeback e fila recuperável do webhook (migration 0053, R2 e R3)')
{
  setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
  const inbox = (id) => sql(`select to_jsonb(i) from public.payment_webhook_inbox i where resource_id = ${lit(String(id))}`)
  const evt = (id, st) => sql(`select to_jsonb(e) from public.payment_webhook_events e where event_key = ${lit(`payment:${id}:${st}`)}`)
  const subEvents = (t, type) => sql(`select count(*) from public.subscription_events where tenant_id = ${lit(t)} and type = ${lit(type)}`)
  const lastSubEvent = (t, type) => sql(`select to_jsonb(e) from public.subscription_events e where tenant_id = ${lit(t)} and type = ${lit(type)} order by id desc limit 1`)
  const applied = (ck) => sql(`select count(*) from public.subscription_events where payload->>'checkout_id' = ${lit(ck)} and to_status = 'active' and type in ('activated','reactivated','upgraded','renewed','renewed_with_change','subscribed_during_trial')`)
  const raw = (ck) => sql(`select raw from public.billing_checkouts where id = ${lit(ck)}`)
  const actives = (t) => sql(`select count(*) from public.subscriptions where tenant_id = ${lit(t)} and status = 'active'`)
  const setStatus = (id, status) => { const p = mp.payments.get(String(id)); mp.payments.set(String(id), { ...p, status }) }
  const reprocess = async (auth = SERVICE_KEY) => { const r = await handlers.webhook(new Request('http://fn/mercadopago-webhook', { method: 'POST', headers: { 'x-ordena-reprocess': '1', authorization: `Bearer ${auth}` } })); return { status: r.status, body: await r.text() } }
  const due = (id) => sql(`update public.payment_webhook_inbox set next_attempt_at = now() - interval '1 second' where resource_id = ${lit(String(id))}`)

  // 1. Pagamento aprovado: fila concluída e evento fechado só depois do sucesso
  let L = fresh(); let c = L.ask('pro'); let p = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
  check('10.1 aprovado: PRO ativo, item da fila "done" e evento concluído', L.st().status === 'active' && inbox(p.id).status === 'done' && evt(p.id, 'approved').processed_at !== null && p.result.status === 'activated', JSON.stringify(p.result))

  // 2. Estorno depois da aprovação
  setStatus(p.id, 'refunded'); let w = await webhook(p.id)
  const r2 = evt(p.id, 'refunded').result
  check('10.2 estorno: cobrança "refunded" com o tipo registrado', L.ck(c.checkout_id) === 'refunded' && raw(c.checkout_id).reversal === 'refunded' && raw(c.checkout_id).reversed_from === 'approved')
  check('10.2 estorno: assinatura suspensa e recursos bloqueados', L.st().status === 'suspended' && L.ent().crm === false, JSON.stringify(L.ent()))
  const e2 = lastSubEvent(L.t, 'payment_refunded')
  check('10.2 estorno: evento "payment_refunded" de active para suspended', e2?.from_status === 'active' && e2?.to_status === 'suspended' && e2?.payload.provider_payment_id === p.id)
  check('10.2 estorno: resultado registrado = operação feita (reversed / suspended)', /"status":"reversed"/.test(r2) && /"subscription":"suspended"/.test(r2), r2)
  const ev2 = subEvents(L.t, 'payment_refunded'); w = await webhook(p.id)
  check('10.2 aviso de estorno repetido: duplicate, nenhum evento novo', w.text === 'duplicate' && subEvents(L.t, 'payment_refunded') === ev2 && L.st().status === 'suspended')
  check('10.2 reativação continua possível pela tela de Assinatura (cotação "reactivation")', userRpc(`public.quote_plan_change(${lit(L.t)}, ${lit(plan('pro'))}, 'monthly')`, L.o).kind === 'reactivation')

  // 3. Chargeback depois da aprovação
  L = fresh(); c = L.ask('pro'); p = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
  setStatus(p.id, 'charged_back'); w = await webhook(p.id)
  check('10.3 chargeback: cobrança "refunded" com reversal=charged_back, assinatura suspensa', L.ck(c.checkout_id) === 'refunded' && raw(c.checkout_id).reversal === 'charged_back' && L.st().status === 'suspended' && L.ent().crm === false)
  check('10.3 chargeback: evento próprio "payment_charged_back" (não confundido com estorno)', subEvents(L.t, 'payment_charged_back') === 1 && subEvents(L.t, 'payment_refunded') === 0 && /"reversal":"charged_back"/.test(evt(p.id, 'charged_back').result))

  // 4. Notificação duplicada (aprovação)
  L = fresh(); c = L.ask('pro'); p = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
  const outs = []; for (let i = 0; i < 3; i++) outs.push((await webhook(p.id)).text)
  check('10.4 três reenvios da aprovação: duplicate, uma assinatura ativa, ativação registrada uma vez', outs.every((x) => x === 'duplicate') && actives(L.t) === 1 && applied(c.checkout_id) === 1 && inbox(p.id).notifications === 4, JSON.stringify(outs))
  L = fresh(); c = L.ask('pro'); const idC = String(++pid); payment(idC, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  const both = await Promise.all([webhook(idC), webhook(idC)])
  check('10.4 duas notificações simultâneas do mesmo pagamento: aplicado uma vez só', actives(L.t) === 1 && applied(c.checkout_id) === 1 && inbox(idC).status === 'done', both.map((x) => `${x.status} ${x.text}`).join(' | '))

  // 5. Fora de ordem
  L = fresh(); c = L.ask('pro'); const idO = String(++pid); payment(idO, c.checkout_id, { transaction_amount: L.amount(c.checkout_id), status: 'refunded' })
  w = await webhook(idO)   // o aviso de aprovação se perdeu/atrasou; o MP já mostra o estorno
  check('10.5 estorno processado antes da aprovação: cobrança "refunded", nada liberado', L.ck(c.checkout_id) === 'refunded' && L.st().status === 'expired' && /never_granted/.test(evt(idO, 'refunded').result))
  w = await webhook(idO)   // o aviso de "aprovado" atrasado chega: a API continua dizendo "refunded"
  check('10.5 aviso de aprovação atrasado: não ativa (estado atual consultado na API)', w.text === 'duplicate' && L.st().status === 'expired' && evt(idO, 'approved') === null)
  // aprovado depois de um estorno já aplicado (ex.: chargeback revertido): não reativa, vai para revisão
  L = fresh(); c = L.ask('pro'); p = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) }); setStatus(p.id, 'charged_back'); await webhook(p.id)
  sql(`update public.payment_webhook_events set event_key = event_key || ':old' where event_key = ${lit(`payment:${p.id}:approved`)}`)   // força uma nova leitura "approved"
  setStatus(p.id, 'approved'); w = await webhook(p.id)
  check('10.5 "aprovado" depois do chargeback: ignorado, assinatura continua suspensa, revisão registrada', L.st().status === 'suspended' && /approved_after_reversal/.test(evt(p.id, 'approved').result) && subEvents(L.t, 'payment_needs_review') >= 1)
  // estorno de OUTRO pagamento da mesma cobrança (pagamento duplicado devolvido)
  L = fresh(); c = L.ask('pro'); const pA = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) }); const pB = await pay(c.checkout_id, { amount: L.amount(c.checkout_id) })
  setStatus(pB.id, 'refunded'); await webhook(pB.id)
  check('10.5 estorno do pagamento duplicado: assinatura continua ativa, revisão', L.st().status === 'active' && L.ck(c.checkout_id) === 'approved' && /reversal_of_other_payment/.test(evt(pB.id, 'refunded').result))
  void pA
  // estorno de um pagamento antigo depois de um pagamento mais novo
  L = fresh(); const cOld = L.ask('pro'); const pOld = await pay(cOld.checkout_id, { amount: L.amount(cOld.checkout_id) })
  const cNew = L.ask('master'); await pay(cNew.checkout_id, { amount: L.amount(cNew.checkout_id) })
  setStatus(pOld.id, 'refunded'); await webhook(pOld.id)
  check('10.5 estorno antigo depois de pagamento mais novo: MASTER continua ativo, revisão', L.st().status === 'active' && L.st().plano === 'master' && /reversal_after_newer_payment/.test(evt(pOld.id, 'refunded').result))

  // 6. Falha temporária do banco
  L = fresh(); c = L.ask('pro'); const idF = String(++pid); payment(idF, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  faults.service_mp_inbox_receive = 1; w = await webhook(idF)
  check('10.6 banco fora do ar no recebimento: 500 (o MP reenvia), nada gravado', w.status === 500 && inbox(idF) === null && L.st().status === 'expired')
  faults.service_apply_checkout = 1; w = await webhook(idF)
  let it = inbox(idF)
  check('10.6 banco fora do ar no processamento: 503, item volta para a fila com nova tentativa agendada', w.status === 503 && it.status === 'pending' && it.attempts === 1 && new Date(it.next_attempt_at) > new Date() && /banco/.test(it.last_error), JSON.stringify({ s: it.status, a: it.attempts, e: it.last_error }))
  check('10.6 evento NÃO marcado como concluído antes do sucesso; plano não ativado', evt(idF, 'approved').processed_at === null && L.st().status === 'expired')

  // 7. Recuperação de evento pendente
  check('10.7 reprocessamento sem a chave de serviço → 401', (await reprocess('chave-errada')).status === 401 && (await reprocess('')).status === 401)
  let rp = await reprocess(); check('10.7 item ainda dentro da espera não é pego antes da hora', inbox(idF).status === 'pending' && L.st().status === 'expired', rp.body)
  due(idF); rp = await reprocess()
  check('10.7 reprocessamento retoma o item vencido: PRO ativo, item "done", evento concluído', L.st().status === 'active' && inbox(idF).status === 'done' && evt(idF, 'approved').processed_at !== null, rp.body)
  // processamento que caiu no meio (posse vencida + evento aberto)
  L = fresh(); c = L.ask('pro'); const idX = String(++pid); payment(idX, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  sql(`insert into public.payment_webhook_inbox(resource_id, status, lease_token, claimed_rev, attempts, locked_until) values (${lit(idX)}, 'processing', gen_random_uuid(), 1, 1, now() - interval '1 minute')`)
  sql(`insert into public.payment_webhook_events(provider, event_key, payload) values ('mercadopago', ${lit(`payment:${idX}:approved`)}, '{}'::jsonb)`)
  rp = await reprocess()
  check('10.7 processamento interrompido (posse vencida, evento aberto) é recuperado', L.st().status === 'active' && inbox(idX).status === 'done' && evt(idX, 'approved').processed_at !== null && applied(c.checkout_id) === 1, rp.body)
  // limite de tentativas → failed (visível no painel) e reativação por nova notificação
  L = fresh(); c = L.ask('pro'); const idD = String(++pid); payment(idD, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  mp.down = true; await webhook(idD); sql(`update public.payment_webhook_inbox set attempts = 7, next_attempt_at = now() - interval '1 second' where resource_id = ${lit(idD)}`)
  await reprocess(); mp.down = false
  check('10.7 após 8 tentativas o item fica "failed" (não fica preso em processamento)', inbox(idD).status === 'failed' && inbox(idD).attempts === 8 && L.st().status === 'expired')
  const admin = sql(`with u as (insert into auth.users(email) values ('qa.admin.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
  sql(`insert into public.platform_admins(user_id, role) values (${lit(admin)}, 'platform_admin')`)
  const h = userRpc(`public.admin_payment_webhook_health()`, admin)
  check('10.7 painel de saúde mostra o item com falha', h.failed >= 1 && h.needs_attention.some((x) => x.resource_id === idD && x.status === 'failed'), JSON.stringify({ failed: h.failed, pending: h.pending }))
  let denied = 'EXECUTOU'; try { userRpc(`public.admin_payment_webhook_health()`, L.o) } catch (e) { denied = e.code }
  check('10.7 lojista não vê o painel de saúde (42501)', denied === '42501', denied)
  w = await webhook(idD)
  check('10.7 nova notificação reativa o item "failed" e conclui', L.st().status === 'active' && inbox(idD).status === 'done' && inbox(idD).attempts === 1)

  // 8. Reprocessamento sem duplicar efeitos
  const snap = (t) => JSON.stringify([actives(t), sql(`select count(*) from public.subscriptions where tenant_id = ${lit(t)}`), sql(`select count(*) from public.subscription_events where tenant_id = ${lit(t)}`)])
  const before8 = snap(L.t)
  userRpc(`public.admin_requeue_payment_webhook(${lit(idD)})`, admin); rp = await reprocess()
  check('10.8 MASTER recoloca um pagamento já aplicado na fila: reprocessado sem efeito novo', snap(L.t) === before8 && inbox(idD).status === 'done', rp.body)
  sql(`update public.payment_webhook_events set processed_at = null where event_key = ${lit(`payment:${idD}:approved`)}`)
  userRpc(`public.admin_requeue_payment_webhook(${lit(idD)})`, admin); await reprocess()
  check('10.8 mesmo com o evento reaberto, o motor não aplica de novo (already_applied)', snap(L.t) === before8 && /already_applied/.test(evt(idD, 'approved').result), evt(idD, 'approved').result)
  setStatus(idD, 'refunded'); await webhook(idD); const afterRefund = snap(L.t)
  userRpc(`public.admin_requeue_payment_webhook(${lit(idD)})`, admin); await reprocess(); await reprocess()
  check('10.8 estorno reprocessado várias vezes: uma suspensão, nenhum evento extra', snap(L.t) === afterRefund && L.st().status === 'suspended' && subEvents(L.t, 'payment_refunded') === 1)
  let requeueDenied = 'EXECUTOU'; try { userRpc(`public.admin_requeue_payment_webhook(${lit(idD)})`, L.o) } catch (e) { requeueDenied = e.code }
  check('10.8 lojista não recoloca itens na fila (42501)', requeueDenied === '42501', requeueDenied)
  check('10.8 fila e histórico sem PII', !hasPII(JSON.stringify(sql(`select jsonb_agg(to_jsonb(i)) from public.payment_webhook_inbox i`)) + JSON.stringify(sql(`select jsonb_agg(payload) from public.subscription_events`))) && !hasPII(logs.join('\n')))

  // 9. Correções da revisão pré-merge (P1–P8)
  console.log('-- 10.9 correções da revisão pré-merge')
  // P1a: resposta ao Mercado Pago antes da varredura
  L = fresh(); c = L.ask('pro'); const idZ = String(++pid); payment(idZ, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  faults.service_apply_checkout = 1; await webhook(idZ); due(idZ)
  const L2 = fresh(); const c2 = L2.ask('pro'); const idY = String(++pid); payment(idY, c2.checkout_id, { transaction_amount: L2.amount(c2.checkout_id) })
  w = await webhook(idY, sign(idY), 'payment', { noSettle: true })
  const zBefore = inbox(idZ).status
  check('P1 webhook responde com o próprio pagamento aplicado e deixa a varredura para depois da resposta', w.status === 200 && L2.st().status === 'active' && zBefore !== 'done' && bg.length > 0, `Z antes: ${zBefore}`)
  await settle()
  check('P1 a varredura (EdgeRuntime.waitUntil) conclui o item atrasado depois', inbox(idZ).status === 'done' && L.st().status === 'active')
  // P1b: tempo limite na consulta ao Mercado Pago
  L = fresh(); c = L.ask('pro'); const idH = String(++pid); payment(idH, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
  process.env.MP_WEBHOOK_TIMEOUT_MS = '300'; mp.hang = true; const t0 = Date.now(); w = await webhook(idH); const took = Date.now() - t0; mp.hang = false
  check('P1 Mercado Pago travado: tempo limite, 502 e item volta para a fila (sem estourar a posse)', w.status === 502 && took < 3000 && inbox(idH).status === 'pending' && /tempo esgotado|timeout|abort/i.test(inbox(idH).last_error), `${took} ms, ${inbox(idH).last_error}`)
  delete process.env.MP_WEBHOOK_TIMEOUT_MS; due(idH); await reprocess()
  check('P1 depois que o Mercado Pago volta, o item é concluído', inbox(idH).status === 'done' && L.st().status === 'active')
  // P2: erro de configuração (função ausente, permissão) é nova tentativa, não conclusão
  for (const [nome, f] of [['função ausente (PGRST202)', { n: 1, status: 404, code: 'PGRST202', message: 'Could not find the function' }], ['permissão negada (42501)', { n: 1, status: 403, code: '42501', message: 'permission denied' }]]) {
    L = fresh(); c = L.ask('pro'); const idK = String(++pid); payment(idK, c.checkout_id, { transaction_amount: L.amount(c.checkout_id) })
    faults.service_apply_checkout = f; w = await webhook(idK)
    check(`P2 ${nome}: 503, item na fila e evento NÃO concluído`, w.status === 503 && inbox(idK).status === 'pending' && evt(idK, 'approved').processed_at === null && L.st().status === 'expired', `${w.status} ${inbox(idK).status}`)
    due(idK); await reprocess()
    check(`P2 ${nome}: corrigida a causa, o reprocessamento aplica`, inbox(idK).status === 'done' && L.st().status === 'active')
  }
  // P3: falha ao consultar a conta (/users/me) não vira "ambiente divergente"
  setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'APP_USR-TESTUSER-p3-' + crypto.randomBytes(4).toString('hex'), MP_ALLOW_NON_TEST_TOKEN: '1', MP_WEBHOOK_SECRET: SECRET })
  L = fresh(); c = L.ask('pro'); const idA = String(++pid); payment(idA, c.checkout_id, { transaction_amount: L.amount(c.checkout_id), live_mode: true })
  mp.meDown = true; w = await webhook(idA); mp.meDown = false
  check('P3 /users/me fora do ar: 502 e nova tentativa (não "env mismatch" definitivo)', w.status === 502 && w.text !== 'env mismatch' && inbox(idA).status === 'pending' && evt(idA, 'approved').processed_at === null && L.st().status === 'expired', `${w.status} ${w.text}`)
  due(idA); await reprocess()
  check('P3 conta de usuário de teste confirmada na nova tentativa: plano ativado', L.st().status === 'active' && inbox(idA).status === 'done')
  setMP({ MP_ENV: 'sandbox', MP_ACCESS_TOKEN: 'TEST-123-fake', MP_WEBHOOK_SECRET: SECRET })
  // P4: recolocar na fila reabre evento que terminou em erro de regra
  L = fresh(); c = L.ask('pro'); const idE = String(++pid); payment(idE, c.checkout_id, { transaction_amount: 1 }); await webhook(idE)
  check('P4 valor menor: evento concluído com "erro:" e plano não ativado', /^erro: .*inferior/.test(evt(idE, 'approved').result) && L.st().status === 'expired')
  w = await webhook(idE); check('P4 sem recolocar, o reenvio continua "duplicate" (nada aplicado)', w.text === 'duplicate' && L.st().status === 'expired')
  sql(`update public.billing_checkouts set amount = 1 where id = ${lit(c.checkout_id)}`)   // MASTER corrigiu a causa (teste)
  const admin2 = sql(`with u as (insert into auth.users(email) values ('qa.admin2.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
  sql(`insert into public.platform_admins(user_id, role) values (${lit(admin2)}, 'platform_admin')`)
  const rq = userRpc(`public.admin_requeue_payment_webhook(${lit(idE)})`, admin2); await reprocess()
  check('P4 MASTER recoloca: evento com erro reaberto e aplicado (auditoria registra a reabertura)', rq.reopened_event === true && L.st().status === 'active' && /activated|reactivated/.test(evt(idE, 'approved').result)
    && sql(`select count(*) from public.audit_logs where action = 'payment_webhook.requeue' and after->>'resource_id' = ${lit(idE)} and after->>'reopened_event_id' is not null`) === 1, evt(idE, 'approved').result)
  const rq2 = userRpc(`public.admin_requeue_payment_webhook(${lit(idE)})`, admin2); await reprocess()
  check('P4 evento concluído com sucesso não é reaberto (sem efeito em dobro)', rq2.reopened_event === false && actives(L.t) === 1 && applied(c.checkout_id) === 1)
  // P5: casos em revisão visíveis no painel de saúde
  const h5 = userRpc(`public.admin_payment_webhook_health()`, admin2)
  const reasons = new Set(h5.needs_review.map((x) => x.reason))
  check('P5 painel lista os casos em revisão (pagamento duplicado, aprovado após chargeback, estorno após pagamento novo)', h5.needs_review_30d >= 3 && ['reversal_of_other_payment', 'approved_after_reversal', 'reversal_after_newer_payment'].every((r) => reasons.has(r)), JSON.stringify([...reasons]))
  check('P5 lista de revisão sem dados pessoais (só ids e motivo)', !hasPII(JSON.stringify(h5)) && h5.needs_review.every((x) => Object.keys(x).sort().join() === 'checkout_id,created_at,provider_payment_id,reason,tenant_id'))
  // P6: estorno de assinatura feita durante o teste grátis devolve o teste
  {
    const o = sql(`with u as (insert into auth.users(email) values ('qa.trialr.' || gen_random_uuid() || '@ordena.test') returning id) select id from u`)
    const t = sql(`select private.provision_tenant('QA TrialR', 'qa-trialr-' || substr(md5(random()::text), 1, 6), ${lit(o)}, 'basic', '41999990000', false)`)
    const trialEnd = sql(`select to_jsonb(trial_ends_at) from public.subscriptions where tenant_id = ${lit(t)} and is_current`)
    const q = userRpc(`public.quote_plan_change(${lit(t)}, ${lit(plan('pro'))}, 'monthly', true)`, o)
    const r = userRpc(`public.request_plan_change(${lit(t)}, ${lit(plan('pro'))}, 'monthly', true, ${Number(q.amount)})`, o)
    const pT = await pay(r.checkout_id, { amount: Number(q.amount) })
    const stT = () => sql(`select jsonb_build_object('status', status, 'trial', trial_ends_at, 'inicio', current_period_start) from public.subscriptions where tenant_id = ${lit(t)} and is_current`)
    check('P6 pré-condição: assinou no teste, período pago começa no fim do teste', stT().status === 'active' && new Date(stT().inicio).getTime() === new Date(trialEnd).getTime())
    setStatus(pT.id, 'refunded'); await webhook(pT.id)
    const s6 = stT()
    check('P6 estorno: volta a ser teste até o fim original (não suspende, dias grátis preservados)', s6.status === 'trialing' && new Date(s6.trial).getTime() === new Date(trialEnd).getTime() && /trial_restored/.test(evt(pT.id, 'refunded').result), JSON.stringify(s6))
    const eT = sql(`select jsonb_object_agg(x.feature_key, x.enabled) from public.get_my_entitlements(${lit(t)}) x`, { role: 'authenticated', uid: o })
    check('P6 durante o teste restaurado a loja continua usando o sistema', Object.values(eT).some(Boolean))
  }
  // P7: token próprio para o reprocessamento (sem precisar da chave de serviço)
  process.env.MP_REPROCESS_TOKEN = crypto.randomBytes(24).toString('hex')
  check('P7 reprocessamento com o token próprio → 200', (await reprocess(process.env.MP_REPROCESS_TOKEN)).status === 200)
  check('P7 chave de serviço continua aceita; token errado → 401', (await reprocess()).status === 200 && (await reprocess(process.env.MP_REPROCESS_TOKEN.slice(0, -1) + 'x')).status === 401)
  process.env.MP_REPROCESS_TOKEN = 'curto'
  check('P7 token com menos de 32 caracteres é ignorado (401)', (await reprocess('curto')).status === 401)
  delete process.env.MP_REPROCESS_TOKEN
  // P8: resultado de evento retomado diz que foi retomado
  check('P8 evento retomado depois de falha temporária: resultado "retomado (tentativa N)"', /^retomado \(tentativa 2\): /.test(evt(idF, 'approved').result) && /^retomado \(tentativa 2\): /.test(evt(idX, 'approved').result), evt(idF, 'approved').result)
  sql(`delete from public.platform_admins where user_id = ${lit(admin2)}`)
  sql(`delete from public.platform_admins where user_id = ${lit(admin)}`)
}

console.log(`\n${results.filter((x) => x[0]).length}/${results.length} verificações aprovadas`)
// limpeza do banco local
sql(`delete from public.payment_webhook_events where event_key like 'payment:9%'`); sql(`delete from public.payment_webhook_inbox where resource_id like '9%'`); sql(`delete from public.tenants where owner_user_id in (select id from auth.users where email like 'qa.%@ordena.test')`); sql(`delete from auth.users where email like 'qa.%@ordena.test'`)
console.error = origErr; process.exit(fails ? 1 : 0)
