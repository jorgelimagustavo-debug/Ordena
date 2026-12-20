// E2E da conta das comandas (ORDENA Comandas fase 2, migração 0044) contra o backend LOCAL, em lojas de QA isoladas:
// taxa de serviço da loja (desligada por padrão), garçom no celular (pré-conta e saldo, sem pagamentos nem fechar conta),
// dono no celular (desconto com motivo, divisão igual, estorno, por itens, dinheiro com troco, comprovante em 58 mm, fechamento),
// fechar com saldo e motivo, taxa retirada de uma conta, Financeiro (uma receita por pagamento, nenhuma por rodada) e isolamento.
// Uso: QA_OWNER_FILE=dono.json QA_WAITER_FILE=garcom.json QA_OTHER_FILE=dono-outra.json \
//      BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-conta.mjs <slug-qa> <slug-outra> <pasta-capturas>
// Credenciais em JSON {email,password} fora do repositório (nunca versionar).
// Travas: só lojas qa-*/teste-* marcadas como teste e só Supabase local; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OTHER, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
for (const s of [SLUG, OTHER]) if (!s || !/^(qa-|teste-)/.test(s) || s === 'morge') die(`slug fora do escopo de QA: ${s}`)
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.VITE_SUPABASE_URL ?? '')) die('este E2E roda só contra o Supabase local')
const cred = (v) => JSON.parse(fs.readFileSync(process.env[v], 'utf8'))
const OWNER = cred('QA_OWNER_FILE'), WAI = cred('QA_WAITER_FILE'), OTH = cred('QA_OTHER_FILE')
for (const c of [OWNER, WAI, OTH]) if (!/^qa\..*@ordena\.test$/.test(c.email)) die('contas precisam ser de QA')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (c, what) => { const x = client(); if ((await x.auth.signInWithPassword(c)).error) die(`login ${what}`); return x }
const owner = await signed(OWNER, 'dono'), wai = await signed(WAI, 'garçom'), other = await signed(OTH, 'outra loja')
const anon = client()
const tenantOf = async (c, slug) => {
  const m = (await c.rpc('get_my_context')).data?.memberships?.find((x) => x.slug === slug)
  if (!m || !m.is_test || m.tenant_id === MORGE) die(`a loja ${slug} precisa ser de teste e pertencer à conta de QA`)
  return m.tenant_id
}
const TID = await tenantOf(owner, SLUG)
await tenantOf(other, OTHER)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 400)) } return v }
const brl = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`
// valores em R$ vêm com espaço inseparável: casa qualquer espaço
const re = (t, end = false) => new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s\\u00a0\\u202f]') + (end ? '$' : ''))
const toastRe = (page, t) => page.getByRole('region', { name: 'Notificações' }).getByText(re(t)).first().waitFor({ timeout: 15000 }).then(() => true, () => false)

console.log('# Preparação (loja de QA, RLS do proprietário)')
if ((must(await owner.from('dining_tables').select('id').eq('tenant_id', TID), 'mesas')).length) die('a loja de QA já tem mesas: provisione uma loja nova')
must(await owner.from('tenant_settings').update({ min_order_value: 0, payment_methods: ['pix', 'cash', 'credit_card'], is_open_override: null }).eq('tenant_id', TID).select(), 'configurações')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Conta QA' }).select().single(), 'categoria')
const prod = async (name, price) => must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name, price, is_active: true }).select().single(), name)
const chopp = await prod('Chopp QA Conta', 12), porcao = await prod('Porção QA Conta', 30)
const tables = must(await owner.from('dining_tables').insert([1, 2, 3].map((n) => ({ tenant_id: TID, label: `Mesa ${n}`, sort_order: n, capacity: 4 }))).select('id, label'), 'mesas')
const T = Object.fromEntries(tables.map((x) => [x.label, x.id]))
ok('taxa de serviço desligada por padrão', !(must(await owner.from('table_billing_settings').select('service_fee_enabled').eq('tenant_id', TID).maybeSingle(), 'taxa'))?.service_fee_enabled)
const waiPerms = must(await wai.rpc('get_my_permissions', { p_tenant: TID }), 'permissões do garçom')
ok('garçom: continua só com ver e lançar nas mesas', JSON.stringify([...waiPerms].sort()) === JSON.stringify(['tables.create', 'tables.view']), JSON.stringify(waiPerms))

const openWithRound = async (label, items) => {
  const s = must(await wai.rpc('open_table', { p_tenant: TID, p_table: T[label] }), `abrir ${label}`).session_id
  const r = must(await wai.rpc('add_table_round', { p_session: s, p_items: items }), `rodada ${label}`)
  const orderId = r.order_id ?? r.id
  must(await owner.rpc('update_order_status', { p_order: orderId, p_status: 'preparing' }), 'preparo')
  must(await owner.rpc('update_order_status', { p_order: orderId, p_status: 'ready' }), 'pronta')
  return { s, orderId }
}

const browser = await chromium.launch()
const errors = []
async function open(ctxOpt, c) {
  const ctx = await browser.newContext({ ...ctxOpt })
  await ctx.addInitScript(() => {
    window.__prints = []; window.addEventListener('ordena:print', (e) => window.__prints.push(e.detail)); window.print = () => {}
    new MutationObserver(() => { const f = document.getElementById('ordena-print-frame'); if (f?.contentWindow && !f.contentWindow.__spy) { f.contentWindow.__spy = true; f.contentWindow.print = () => {} } })
      .observe(document, { childList: true, subtree: true })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) })
  page.on('dialog', (d) => { errors.push(`diálogo nativo: ${d.message()}`); d.dismiss() })
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, '')}`) })
  await page.goto(`${BASE}/entrar`)
  await page.getByLabel('E-mail').fill(c.email); await page.getByLabel('Senha').fill(c.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app\//, { timeout: 30000 })
  return page
}
const toast = async (page, text) => page.getByRole('region', { name: 'Notificações' }).getByText(text).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
const tableBtn = (page, label) => page.getByRole('list', { name: 'Mesas do salão' }).getByRole('button', { name: new RegExp(`^${label},`) })
const frameText = (page) => page.evaluate(() => (document.getElementById('ordena-print-frame')?.contentDocument?.body?.innerText ?? '').replace(/[\s\u00a0\u202f]+/g, ' '))
const lastPrint = (page) => page.evaluate(() => window.__prints.at(-1) ?? null)
const saldo = async (scope) => flat(await scope.getByTestId('saldo-conta').innerText())
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false })
const toMesas = async (page) => { await page.goto(`${BASE}/app/${SLUG}/mesas`); await page.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 }) }

console.log('# Dono: taxa de serviço da loja (10%)')
const desk = await open({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 }, OWNER)
await toMesas(desk)
await desk.getByRole('button', { name: 'Taxa de serviço' }).click()
const fd = desk.getByRole('dialog', { name: 'Taxa de serviço' })
ok('configuração: começa desligada', await fd.getByRole('button', { name: 'Desligada' }).getAttribute('aria-pressed') === 'true')
await fd.getByRole('button', { name: 'Ligada', exact: true }).click()
await fd.getByLabel('Porcentagem').fill('10')
await fd.getByRole('button', { name: 'Salvar' }).click()
ok('configuração salva', await toast(desk, 'Taxa de serviço salva'))
const fee = must(await owner.from('table_billing_settings').select('service_fee_enabled, service_fee_pct').eq('tenant_id', TID).single(), 'taxa')
ok('banco: taxa ligada em 10%', fee.service_fee_enabled === true && Number(fee.service_fee_pct) === 10, JSON.stringify(fee))

console.log('# Garçom no celular: pré-conta e saldo, sem pagamentos')
const m1 = await openWithRound('Mesa 1', [{ product_id: chopp.id, quantity: 2, addon_ids: [] }, { product_id: porcao.id, quantity: 1, addon_ids: [] }])
const phoneW = await open({ ...devices['iPhone 13'] }, WAI)
await toMesas(phoneW)
await tableBtn(phoneW, 'Mesa 1').click()
const wd = phoneW.getByRole('dialog', { name: 'Mesa 1', exact: true })
await wd.getByTestId('saldo-conta').waitFor({ timeout: 15000 })
ok('garçom vê consumo, taxa e saldo (R$ 54,00 + 10% = R$ 59,40)', (await saldo(wd)).includes(brl(59.4)) && flat(await wd.getByLabel('Resumo da conta').innerText()).includes('Taxa de serviço (10%)'))
ok('garçom: sem "Fechar conta"', await wd.getByRole('button', { name: 'Fechar conta' }).count() === 0)
await wd.getByRole('button', { name: 'Imprimir pré-conta' }).click()
await until(async () => (await frameText(phoneW)).includes('PRÉ-CONTA'))
const pre = await frameText(phoneW)
ok('pré-conta impressa: itens, taxa opcional, total e aviso fiscal', pre.includes('Chopp QA Conta') && pre.includes('A taxa de serviço é opcional') && pre.includes(brl(59.4)) && pre.includes('Não é documento fiscal'), pre)
ok('pré-conta: bobina da loja (80 mm) e tipo "bill"', (await lastPrint(phoneW))?.paper === '80mm' && (await lastPrint(phoneW))?.kind === 'bill')
await shot(phoneW, '01-garcom-pre-conta')
const wb = must(await wai.rpc('table_bill', { p_session: m1.s }), 'conta do garçom')
ok('servidor: garçom não recebe a lista de pagamentos nem telefone', wb.payments === null && wb.can_manage === false && !JSON.stringify(wb).includes('phone'))
ok('servidor: garçom não registra pagamento', (await wai.rpc('add_table_payment', { p_session: m1.s, p_amount: 10, p_method: 'pix', p_tendered: null })).error?.code === '42501')
ok('servidor: garçom não dá desconto', (await wai.rpc('set_table_discount', { p_session: m1.s, p_amount: 5, p_percent: null, p_reason: 'teste' })).error?.code === '42501')
ok('servidor: garçom não fecha conta', (await wai.rpc('settle_table', { p_session: m1.s })).error?.code === '42501')
ok('garçom: não lê pagamentos nem financeiro', (must(await wai.from('table_payments').select('id').eq('tenant_id', TID), 'p')).length === 0
  && (must(await wai.from('financial_transactions').select('id').eq('tenant_id', TID), 'f')).length === 0)

console.log('# Dono no celular: desconto, divisão igual, estorno, por itens, dinheiro com troco')
const phone = await open({ ...devices['iPhone 13'] }, OWNER)
await toMesas(phone)
await tableBtn(phone, 'Mesa 1').click()
await phone.getByRole('dialog', { name: 'Mesa 1', exact: true }).getByRole('button', { name: 'Fechar conta' }).click()
const bd = phone.getByRole('dialog', { name: 'Fechar conta · Mesa 1' })
await bd.getByTestId('saldo-conta').waitFor({ timeout: 15000 })
ok('conta: saldo R$ 59,40', (await saldo(bd)).includes(brl(59.4)))
await bd.getByRole('button', { name: 'Desconto' }).click()
await bd.getByLabel('Desconto em reais').fill('4')
await bd.getByRole('button', { name: 'Aplicar desconto' }).isDisabled().then((d) => ok('desconto exige motivo', d))
await bd.getByLabel('Motivo do desconto').fill('Cliente fiel')
await bd.getByRole('button', { name: 'Aplicar desconto' }).click()
ok('desconto aplicado', await toast(phone, 'Desconto aplicado'))
await until(async () => (await saldo(bd)).includes(brl(55)))
ok('desconto R$ 4,00 antes da taxa: (54 − 4) + 10% = R$ 55,00', (await saldo(bd)).includes(brl(55)))
await bd.getByRole('button', { name: 'Pix', exact: true }).click()
await bd.getByRole('group', { name: 'Como pagar' }).getByRole('button', { name: 'Dividir igual' }).click()
ok('divisão igual por 2: botão "Receber R$ 27,50"', await bd.getByRole('button', { name: re(`Receber ${brl(27.5)}`, true) }).count() === 1)
await shot(phone, '02-dono-dividir-igual')
await bd.getByRole('button', { name: re(`Receber ${brl(27.5)}`, true) }).click()
ok('pagamento parcial registrado', await toastRe(phone, `Pagamento de ${brl(27.5)} registrado`))
await until(async () => (await saldo(bd)).includes(brl(27.5)))
ok('saldo restante R$ 27,50', (await saldo(bd)).includes(brl(27.5)))
await bd.getByRole('button', { name: 'Estornar' }).click()
await bd.getByLabel(`Motivo do estorno de ${brl(27.5)}`).fill('Lançado na forma errada')
await bd.getByRole('button', { name: 'Confirmar estorno' }).click()
ok('estorno feito', await toast(phone, 'Pagamento estornado'))
await until(async () => (await saldo(bd)).includes(brl(55)))
ok('estorno devolve o valor ao saldo (R$ 55,00)', (await saldo(bd)).includes(brl(55)))
await bd.getByRole('button', { name: 'Cartão de crédito', exact: true }).click()
await bd.getByRole('group', { name: 'Como pagar' }).getByRole('button', { name: 'Por itens' }).click()
await bd.getByRole('checkbox', { name: /Porção QA Conta/ }).check()
ok('por itens: porção com a parte de desconto e taxa (30 × 55/54 = R$ 30,56)', await bd.getByRole('button', { name: re(`Receber ${brl(30.56)}`, true) }).count() === 1)
await bd.getByRole('button', { name: re(`Receber ${brl(30.56)}`, true) }).click()
ok('pagamento por itens registrado', await toastRe(phone, `Pagamento de ${brl(30.56)} registrado`))
await until(async () => (await saldo(bd)).includes(brl(24.44)))
ok('saldo restante R$ 24,44', (await saldo(bd)).includes(brl(24.44)))
await bd.getByRole('group', { name: 'Bobina' }).getByRole('button', { name: '58 mm' }).click()
const cardRow = bd.getByRole('listitem', { name: re(`Cartão de crédito ${brl(30.56)}`) })
await cardRow.getByRole('button', { name: 'Comprovante' }).click()
await until(async () => (await frameText(phone)).includes('COMPROVANTE'))
const rc = await frameText(phone)
ok('comprovante em 58 mm: valor, forma, por itens e saldo', (await lastPrint(phone))?.paper === '58mm' && rc.includes(brl(30.56)) && rc.includes('Cartão de crédito') && rc.includes(brl(24.44)) && rc.includes('Não é documento fiscal'), rc)
await bd.getByRole('button', { name: 'Dinheiro', exact: true }).click()
await bd.getByRole('group', { name: 'Como pagar' }).getByRole('button', { name: 'Valor' }).click()
await bd.getByLabel('Valor recebido em dinheiro (opcional)').fill('50')
ok('dinheiro: troco de R$ 25,56', flat(await bd.innerText()).includes(`Troco: ${brl(25.56)}`))
await shot(phone, '03-dono-dinheiro-troco')
ok('valor cobre o saldo: botão "Fechar conta · R$ 24,44"', await bd.getByRole('button', { name: re(`Fechar conta · ${brl(24.44)}`, true) }).count() === 1)
await bd.getByRole('button', { name: re(`Fechar conta · ${brl(24.44)}`, true) }).click()
ok('conta fechada', await toast(phone, 'Conta fechada'))

const pays = must(await owner.from('table_payments').select('id, amount, method, status, split_kind, tendered, change_amount').eq('session_id', m1.s).order('created_at'), 'pagamentos')
ok('pagamentos: 3 (1 estornado), pix igual, cartão por itens, dinheiro com troco',
  pays.length === 3 && pays[0].status === 'refunded' && pays[0].split_kind === 'equal' && pays[1].split_kind === 'items' && pays[1].method === 'credit_card'
  && pays[2].method === 'cash' && Number(pays[2].tendered) === 50 && Number(pays[2].change_amount) === 25.56 && pays.slice(1).every((p) => p.status === 'paid'), JSON.stringify(pays))
const fin = must(await owner.from('financial_transactions').select('amount, status, payment_method, table_payment_id').eq('tenant_id', TID).in('table_payment_id', pays.map((p) => p.id)), 'financeiro')
const perRound = must(await owner.from('financial_transactions').select('id').eq('tenant_id', TID).eq('order_id', m1.orderId), 'financeiro por rodada')
const conf = fin.filter((f) => f.status === 'confirmed')
ok('Financeiro: 1 receita por pagamento, a estornada cancelada, soma R$ 55,00 e nenhuma por rodada',
  fin.length === 3 && fin.filter((f) => f.status === 'cancelled').length === 1 && Math.round(conf.reduce((s, f) => s + Number(f.amount), 0) * 100) === 5500 && perRound.length === 0, JSON.stringify({ fin, perRound }))
const ses = must(await owner.from('table_sessions').select('status, total, paid_amount, discount_amount, discount_reason, service_fee_amount, payment_method').eq('id', m1.s).single(), 'comanda')
ok('comanda fechada: total 55, pago 55, desconto 4 com motivo, taxa 5, "várias formas"', ses.status === 'closed' && Number(ses.total) === 55 && Number(ses.paid_amount) === 55
  && Number(ses.discount_amount) === 4 && ses.discount_reason === 'Cliente fiel' && Number(ses.service_fee_amount) === 5 && ses.payment_method === 'multiple', JSON.stringify(ses))
const ord = must(await owner.from('orders').select('status, payment_status').eq('id', m1.orderId).single(), 'rodada')
ok('rodada entregue e paga', ord.status === 'delivered' && ord.payment_status === 'paid', JSON.stringify(ord))
const ev = must(await owner.from('table_session_events').select('kind').eq('session_id', m1.s).order('created_at'), 'eventos').map((e) => e.kind)
ok('linha do tempo: desconto, pagamentos, estorno e fechamento', ev.includes('discount_set') && ev.filter((k) => k === 'payment_added').length === 3 && ev.includes('payment_refunded') && ev.at(-1) === 'closed', JSON.stringify(ev))

console.log('# Dono no computador: taxa retirada de uma conta e fechar com saldo (motivo)')
const m2 = await openWithRound('Mesa 2', [{ product_id: chopp.id, quantity: 1, addon_ids: [] }])
const m3 = await openWithRound('Mesa 3', [{ product_id: chopp.id, quantity: 1, addon_ids: [] }])
await toMesas(desk)
await tableBtn(desk, 'Mesa 3').click()
await desk.getByRole('dialog', { name: 'Mesa 3', exact: true }).getByRole('button', { name: 'Fechar conta' }).click()
const b3 = desk.getByRole('dialog', { name: 'Fechar conta · Mesa 3' })
await b3.getByTestId('saldo-conta').waitFor({ timeout: 15000 })
ok('Mesa 3 com taxa: R$ 13,20', (await saldo(b3)).includes(brl(13.2)))
await b3.getByRole('button', { name: 'Taxa de serviço' }).click()
await b3.getByRole('button', { name: 'Tirar a taxa' }).click()
ok('taxa retirada desta conta', await toast(desk, 'Taxa de serviço retirada'))
await until(async () => (await saldo(b3)).includes(brl(12)))
await b3.getByRole('button', { name: 'Pix', exact: true }).click()
await b3.getByRole('button', { name: re(`Fechar conta · ${brl(12)}`, true) }).click()
ok('Mesa 3 fechada sem taxa (R$ 12,00)', await toast(desk, 'Conta fechada'))
const s3 = must(await owner.from('table_sessions').select('status, total, service_fee_pct, service_fee_amount, payment_method').eq('id', m3.s).single(), 'mesa 3')
ok('banco: Mesa 3 com taxa 0 e total 12 no Pix', s3.status === 'closed' && Number(s3.total) === 12 && Number(s3.service_fee_pct) === 0 && Number(s3.service_fee_amount) === 0 && s3.payment_method === 'pix', JSON.stringify(s3))
await desk.reload(); await desk.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
await tableBtn(desk, 'Mesa 2').click()
await desk.getByRole('dialog', { name: 'Mesa 2', exact: true }).getByRole('button', { name: 'Fechar conta' }).click()
const b2 = desk.getByRole('dialog', { name: 'Fechar conta · Mesa 2' })
await b2.getByTestId('saldo-conta').waitFor({ timeout: 15000 })
await b2.getByRole('button', { name: 'Fechar com saldo…' }).click()
const fs2 = b2.getByRole('region', { name: 'Fechar com saldo' })
ok('fechar com saldo exige motivo', await fs2.getByRole('button', { name: 'Fechar com saldo' }).isDisabled())
await fs2.getByLabel('Motivo').fill('Cortesia autorizada pelo gerente')
await shot(desk, '04-fechar-com-saldo')
await fs2.getByRole('button', { name: 'Fechar com saldo' }).click()
await desk.getByRole('alertdialog').getByRole('button', { name: 'Fechar com saldo' }).click()
ok('conta fechada com saldo', await toast(desk, 'Conta fechada com saldo'))
const s2 = must(await owner.from('table_sessions').select('status, total, paid_amount, close_reason').eq('id', m2.s).single(), 'mesa 2')
const ev2 = must(await owner.from('table_session_events').select('kind').eq('session_id', m2.s), 'eventos 2').map((e) => e.kind)
const fin2 = must(await owner.from('financial_transactions').select('id').eq('tenant_id', TID).eq('order_id', m2.orderId), 'fin 2')
ok('banco: fechada com pago 0, motivo e evento "force_closed", sem receita', s2.status === 'closed' && Number(s2.total) === 13.2 && Number(s2.paid_amount) === 0
  && s2.close_reason === 'Cortesia autorizada pelo gerente' && ev2.includes('force_closed') && fin2.length === 0, JSON.stringify({ s2, ev2, fin2 }))

console.log('# Isolamento')
ok('outra loja não lê a conta', !!(await other.rpc('table_bill', { p_session: m1.s })).error)
ok('outra loja não registra pagamento nem estorna', !!(await other.rpc('add_table_payment', { p_session: m1.s, p_amount: 1, p_method: 'pix', p_tendered: null })).error
  && !!(await other.rpc('refund_table_payment', { p_payment: pays[1].id, p_reason: 'outra loja' })).error)
ok('outra loja não vê pagamentos nem configuração', (must(await other.from('table_payments').select('id').eq('tenant_id', TID), 'p')).length === 0
  && (must(await other.from('table_billing_settings').select('tenant_id').eq('tenant_id', TID), 'c')).length === 0)
ok('outra loja não muda a taxa desta loja', !!(await other.rpc('save_table_billing_settings', { p_tenant: TID, p_service_fee_enabled: false, p_service_fee_pct: 10 })).error)
ok('visitante não lê a conta', !!(await anon.rpc('table_bill', { p_session: m1.s })).error)
ok('nenhuma comanda aberta ao final', (must(await owner.from('table_sessions').select('id').eq('tenant_id', TID).eq('status', 'open'), 'abertas')).length === 0)

ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
