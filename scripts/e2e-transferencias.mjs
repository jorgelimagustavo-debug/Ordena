// E2E das transferências e correções das comandas (ORDENA Comandas fase 3, migração 0045) contra o backend LOCAL,
// em lojas de QA isoladas: garçom no celular (sem trocar de lugar, mover ou corrigir), dono no celular trocando a comanda
// de mesa com motivo, dono no computador movendo a rodada inteira para uma mesa livre e parte de uma rodada para um número
// de comanda, correção e remoção de itens com motivo, item pago que não sai da comanda, estoque coerente, Financeiro sem
// receita nova, linha do tempo completa e isolamento entre lojas.
// Uso: QA_OWNER_FILE=dono.json QA_WAITER_FILE=garcom.json QA_OTHER_FILE=dono-outra.json \
//      BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-transferencias.mjs <slug-qa> <slug-outra> <pasta-capturas>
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

console.log('# Preparação (loja de QA MASTER com estoque, RLS do proprietário)')
if ((must(await owner.from('dining_tables').select('id').eq('tenant_id', TID), 'mesas')).length) die('a loja de QA já tem mesas: provisione uma loja nova')
must(await owner.from('tenant_settings').update({ min_order_value: 0, payment_methods: ['pix', 'cash', 'credit_card'], is_open_override: null }).eq('tenant_id', TID).select(), 'configurações')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Trocas QA' }).select().single(), 'categoria')
const prod = async (name, price, track = false) => must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name, price, is_active: true, track_stock: track }).select().single(), name)
const chopp = await prod('Chopp QA Troca', 10, true), porcao = await prod('Porção QA Troca', 30), agua = await prod('Água QA Troca', 5)
must(await owner.from('stock_movements').insert({ tenant_id: TID, product_id: chopp.id, qty_delta: 50, reason: 'purchase', note: 'Estoque inicial do QA' }).select(), 'estoque inicial')
const stock = async () => (must(await owner.from('stock_movements').select('qty_delta').eq('product_id', chopp.id), 'estoque')).reduce((s, m) => s + Number(m.qty_delta), 0)
const tables = must(await owner.from('dining_tables').insert([1, 2, 3, 4].map((n) => ({ tenant_id: TID, label: `Mesa ${n}`, sort_order: n, capacity: 4 }))).select('id, label'), 'mesas')
const T = Object.fromEntries(tables.map((x) => [x.label, x.id]))
const fin0 = (must(await owner.from('financial_transactions').select('id').eq('tenant_id', TID), 'financeiro')).length
const waiPerms = must(await wai.rpc('get_my_permissions', { p_tenant: TID }), 'permissões do garçom')
ok('garçom: continua só com ver e lançar nas mesas', JSON.stringify([...waiPerms].sort()) === JSON.stringify(['tables.create', 'tables.view']), JSON.stringify(waiPerms))

// Mesa 1 aberta pelo garçom: rodada A (4 chopes + 1 porção) e rodada B (2 águas)
const S1 = must(await wai.rpc('open_table', { p_tenant: TID, p_table: T['Mesa 1'] }), 'abrir Mesa 1').session_id
const rA = must(await wai.rpc('add_table_round', { p_session: S1, p_items: [{ product_id: chopp.id, quantity: 4, addon_ids: [] }, { product_id: porcao.id, quantity: 1, addon_ids: [] }] }), 'rodada A')
const rB = must(await wai.rpc('add_table_round', { p_session: S1, p_items: [{ product_id: agua.id, quantity: 2, addon_ids: [] }] }), 'rodada B')
const RA = rA.order_id ?? rA.id, RB = rB.order_id ?? rB.id
const orderA = must(await owner.from('orders').select('number, status').eq('id', RA).single(), 'rodada A')
ok('cenário: Mesa 1 com R$ 80,00 e baixa de 4 chopes', Number(must(await owner.rpc('table_bill', { p_session: S1 }), 'conta').subtotal) === 80 && await stock() === 46)

const browser = await chromium.launch()
const errors = []
async function open(ctxOpt, c) {
  const ctx = await browser.newContext({ ...ctxOpt })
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
const card = (page, list, label) => page.getByRole('list', { name: list }).getByRole('button', { name: new RegExp(`^${label},`) })
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false })
const toMesas = async (page) => { await page.goto(`${BASE}/app/${SLUG}/mesas`); await page.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 }) }
const openSession = async (page, list, label) => {
  await card(page, list, label).click()
  const d = page.getByRole('dialog', { name: label, exact: true })
  await d.getByTestId('total-mesa').waitFor({ timeout: 15000 })
  return d
}
const moreAction = async (page, dialog, name) => { await dialog.getByRole('button', { name: 'Mais ações' }).click(); await page.getByRole('menuitem', { name }).click() }
const events = async (s) => must(await owner.from('table_session_events').select('kind, data').eq('session_id', s).order('id'), 'eventos')

console.log('# Garçom no celular: só acompanha e lança (sem trocar, mover ou corrigir)')
const phoneW = await open({ ...devices['iPhone 13'] }, WAI)
await toMesas(phoneW)
const wd = await openSession(phoneW, 'Mesas do salão', 'Mesa 1')
ok('garçom: sem "Trocar de mesa"', await wd.getByRole('button', { name: 'Trocar de mesa' }).count() === 0)
await wd.getByRole('button', { name: 'Mais ações' }).click()
ok('garçom: menu sem "Mover itens" e "Corrigir itens"', await phoneW.getByRole('menuitem', { name: 'Mover itens' }).count() === 0
  && await phoneW.getByRole('menuitem', { name: 'Corrigir itens' }).count() === 0 && await phoneW.getByRole('menuitem', { name: 'Editar dados' }).count() === 1)
await phoneW.keyboard.press('Escape')
await shot(phoneW, '01-garcom-sem-transferencia')
const itemA = must(await owner.rpc('table_bill', { p_session: S1 }), 'conta').items.find((i) => i.name === 'Chopp QA Troca')
ok('servidor: garçom não troca de mesa, não move e não corrige (42501)',
  (await wai.rpc('transfer_session', { p_session: S1, p_table: T['Mesa 2'] })).error?.code === '42501'
  && (await wai.rpc('move_table_items', { p_session: S1, p_items: [{ id: itemA.id, quantity: 1 }], p_target_table: T['Mesa 2'] })).error?.code === '42501'
  && (await wai.rpc('correct_table_item', { p_item: itemA.id, p_quantity: 1, p_reason: 'teste do garçom' })).error?.code === '42501')
ok('garçom: não lê pagamentos nem financeiro', (must(await wai.from('table_payments').select('id').eq('tenant_id', TID), 'p')).length === 0
  && (must(await wai.from('financial_transactions').select('id').eq('tenant_id', TID), 'f')).length === 0)

console.log('# Dono no celular: trocar a comanda de mesa com motivo')
const phone = await open({ ...devices['iPhone 13'] }, OWNER)
await toMesas(phone)
const pd = await openSession(phone, 'Mesas do salão', 'Mesa 1')
await pd.getByRole('button', { name: 'Trocar de mesa' }).click()
const td = phone.getByRole('dialog', { name: 'Trocar Mesa 1 de lugar' })
await td.getByLabel('Motivo (opcional)').fill('x')
ok('motivo curto bloqueia a troca', await td.getByRole('button', { name: 'Mesa 3', exact: true }).isDisabled())
await td.getByLabel('Motivo (opcional)').fill('Cliente pediu a janela')
await shot(phone, '02-trocar-de-lugar')
await td.getByRole('button', { name: 'Mesa 3', exact: true }).click()
ok('comanda movida para a Mesa 3', await toast(phone, 'Comanda movida para Mesa 3'))
const s1 = must(await owner.from('table_sessions').select('table_id, status').eq('id', S1).single(), 'comanda')
const ev1 = (await events(S1)).at(-1)
ok('banco: a comanda (rodadas e total) está na Mesa 3; evento com origem, destino e motivo', s1.table_id === T['Mesa 3'] && s1.status === 'open'
  && ev1.kind === 'transferred' && ev1.data.from === 'Mesa 1' && ev1.data.to === 'Mesa 3' && ev1.data.reason === 'Cliente pediu a janela', JSON.stringify(ev1))
const md = phone.getByRole('dialog', { name: 'Mesa 3', exact: true })
await md.getByTestId('total-mesa').waitFor({ timeout: 15000 })
await md.getByText('Histórico da comanda').click()
ok('histórico na tela: "Trocada de Mesa 1 para Mesa 3 · Cliente pediu a janela"', flat(await md.getByRole('list', { name: 'Histórico da comanda' }).innerText()).includes('Trocada de Mesa 1 para Mesa 3 · Cliente pediu a janela'))
ok('servidor: a mesma mesa (22023) e mesa ocupada (23505) são recusadas', (await owner.rpc('transfer_session', { p_session: S1, p_table: T['Mesa 3'] })).error?.code === '22023'
  && (await owner.rpc('open_table', { p_tenant: TID, p_table: T['Mesa 4'] })).data && (await owner.rpc('transfer_session', { p_session: S1, p_table: T['Mesa 4'] })).error?.code === '23505')
const S4 = must(await owner.from('table_sessions').select('id').eq('table_id', T['Mesa 4']).eq('status', 'open').single(), 'Mesa 4').id

console.log('# Dono no computador: mover a rodada inteira para uma mesa livre e parte de uma rodada para uma comanda numerada')
const desk = await open({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 }, OWNER)
await toMesas(desk)
let dd = await openSession(desk, 'Mesas do salão', 'Mesa 3')
await moreAction(desk, dd, 'Mover itens')
let mv = desk.getByRole('dialog', { name: 'Mover itens · Mesa 3' })
await mv.getByRole('list', { name: 'Itens para mover' }).waitFor({ timeout: 15000 })
await mv.getByRole('checkbox', { name: /Água QA Troca/ }).check()
await mv.getByLabel('Para onde').selectOption({ label: 'Mesa 2' })
await mv.getByLabel('Motivo (opcional)').fill('Pediu na mesa errada')
ok('resumo: 2 itens · R$ 10,00 saem desta conta', flat(await mv.innerText()).includes(`2 itens · ${brl(10)} saem desta conta`))
await shot(desk, '03-mover-itens')
await mv.getByRole('button', { name: 'Mover para Mesa 2' }).click()
ok('2 águas movidas para a Mesa 2', await toast(desk, '2 itens movidos para Mesa 2'))
const oB = must(await owner.from('orders').select('table_session_id, customer_name, number').eq('id', RB).single(), 'rodada B')
const S2 = must(await owner.from('table_sessions').select('id').eq('table_id', T['Mesa 2']).eq('status', 'open').single(), 'Mesa 2').id
ok('banco: a rodada das águas mudou de comanda (mesmo pedido), a Mesa 2 foi aberta', oB.table_session_id === S2 && oB.customer_name === 'Mesa 2', JSON.stringify(oB))
const ev2 = await events(S2)
ok('linha do tempo da Mesa 2: aberta e itens recebidos com motivo (sem "rodada lançada")', JSON.stringify(ev2.map((e) => e.kind)) === '["opened","items_moved_in"]'
  && ev2[1].data.from === 'Mesa 3' && ev2[1].data.reason === 'Pediu na mesa errada', JSON.stringify(ev2))

await until(async () => (await dd.getByTestId('total-mesa').innerText()).includes('70'))
await moreAction(desk, dd, 'Mover itens')
mv = desk.getByRole('dialog', { name: 'Mover itens · Mesa 3' })
await mv.getByRole('checkbox', { name: /Chopp QA Troca/ }).check()
const qtyGroup = mv.getByRole('group', { name: 'Quantidade de Chopp QA Troca a mover' })
for (let i = 0; i < 3; i++) await qtyGroup.getByRole('button', { name: 'Diminuir' }).click()
await mv.getByLabel('Para onde').selectOption({ label: 'Número de comanda…' })
await mv.getByLabel('Número da comanda').fill('15')
await mv.getByRole('button', { name: 'Mover para Comanda 15' }).click()
ok('1 chope movido para a Comanda 15 (criada)', await toast(desk, '1 item movido para Comanda 15'))
const tab15 = must(await owner.from('dining_tables').select('id').eq('tenant_id', TID).eq('kind', 'tab').eq('tab_number', 15).single(), 'Comanda 15')
const S15 = must(await owner.from('table_sessions').select('id').eq('table_id', tab15.id).eq('status', 'open').single(), 'sessão 15').id
const r15 = must(await owner.from('orders').select('id, status, total, notes, payment_method, order_items(quantity, product_id)').eq('table_session_id', S15), 'rodada 15')
const oA = must(await owner.from('orders').select('subtotal, total, order_items(name, quantity, total)').eq('id', RA).single(), 'rodada A')
ok('rodada nova na Comanda 15: mesmo status na cozinha, 1 chope, R$ 10,00 e nota de origem',
  r15.length === 1 && r15[0].status === orderA.status && Number(r15[0].total) === 10 && r15[0].payment_method === 'tab' && r15[0].notes.startsWith('Itens transferidos de Mesa 3')
  && r15[0].order_items[0].quantity === 1 && r15[0].order_items[0].product_id === chopp.id, JSON.stringify(r15))
ok('origem recalculada: 3 chopes + porção = R$ 60,00', Number(oA.subtotal) === 60 && Number(oA.total) === 60
  && oA.order_items.find((i) => i.name === 'Chopp QA Troca')?.quantity === 3, JSON.stringify(oA))
ok('estoque: a baixa continua de 4 chopes (passa 1 de uma rodada para a outra)', await stock() === 46)
ok('Financeiro: nenhuma receita criada pelas trocas', (must(await owner.from('financial_transactions').select('id').eq('tenant_id', TID), 'f')).length === fin0)
await desk.keyboard.press('Escape').catch(() => {})

console.log('# Dono no celular: corrigir e remover itens com motivo')
await toMesas(phone)
const cd = await openSession(phone, 'Mesas do salão', 'Mesa 3')
await moreAction(phone, cd, 'Corrigir itens')
let cx = phone.getByRole('dialog', { name: 'Corrigir itens · Mesa 3' })
await cx.getByRole('radio', { name: /Chopp QA Troca/ }).check()
ok('quantidade sugerida: 3 → 2', (await cx.getByRole('group', { name: 'Nova quantidade de Chopp QA Troca' }).innerText()).includes('2'))
ok('correção exige motivo', await cx.getByRole('button', { name: 'Corrigir para 2' }).isDisabled())
await cx.getByLabel('Motivo', { exact: true }).fill('Lançado a mais')
await shot(phone, '04-corrigir-item')
await cx.getByRole('button', { name: 'Corrigir para 2' }).click()
ok('chope corrigido para 2', await toast(phone, 'Chopp QA Troca corrigido para 2'))
ok('estoque: o chope corrigido volta (baixa de 3)', await until(async () => (await stock()) === 47))
await cx.getByRole('radio', { name: /Porção QA Troca/ }).check()
await cx.getByRole('group', { name: 'Nova quantidade de Porção QA Troca' }).waitFor()
await cx.getByLabel('Motivo', { exact: true }).fill('Saiu errado na cozinha')
await cx.getByRole('button', { name: 'Remover item' }).click()
ok('porção removida', await toast(phone, 'Porção QA Troca removido'))
const evC = (await events(S1)).slice(-2)
ok('linha do tempo: item corrigido (3 → 2, R$ 10,00) e item removido (R$ 30,00), com motivos',
  evC[0].kind === 'item_corrected' && evC[0].data.from === 3 && evC[0].data.to === 2 && Number(evC[0].data.amount) === 10 && evC[0].data.reason === 'Lançado a mais'
  && evC[1].kind === 'item_removed' && Number(evC[1].data.amount) === 30 && evC[1].data.reason === 'Saiu errado na cozinha', JSON.stringify(evC))
await phone.keyboard.press('Escape')
await until(async () => flat(await cd.getByTestId('total-mesa').innerText()).includes(brl(20)))
ok('Mesa 3 agora com R$ 20,00', flat(await cd.getByTestId('total-mesa').innerText()).includes(brl(20)))
await cd.getByText('Histórico da comanda').click()
const hist = flat(await cd.getByRole('list', { name: 'Histórico da comanda' }).innerText())
ok('histórico na tela: itens enviados, correção e remoção', hist.includes('Itens enviados para Mesa 2: 2x Água QA Troca · Pediu na mesa errada')
  && hist.includes('Itens enviados para Comanda 15: 1x Chopp QA Troca') && hist.includes(`Chopp QA Troca corrigido de 3 para 2 (rodada #${orderA.number}) · −${brl(10)} · Lançado a mais`)
  && hist.includes(`Porção QA Troca removido (rodada #${orderA.number}) · −${brl(30)} · Saiu errado na cozinha`), hist)
await shot(phone, '05-historico')

console.log('# Item pago não sai da comanda e a conta não fica menor que o pago')
const bill2 = must(await owner.rpc('table_bill', { p_session: S2 }), 'conta Mesa 2')
const aguaItem = bill2.items.find((i) => i.name === 'Água QA Troca')
must(await owner.rpc('add_table_payment', { p_session: S2, p_amount: 1, p_method: 'pix', p_tendered: null, p_split_kind: 'items', p_split_parts: null,
  p_items: [{ id: aguaItem.id, quantity: 1 }] }), 'pagar 1 água')
await toMesas(desk)
dd = await openSession(desk, 'Mesas do salão', 'Mesa 2')
await moreAction(desk, dd, 'Mover itens')
mv = desk.getByRole('dialog', { name: 'Mover itens · Mesa 2' })
await mv.getByRole('list', { name: 'Itens para mover' }).waitFor({ timeout: 15000 })
ok('na tela: só 1 água pode sair e a paga fica', flat(await mv.getByRole('list', { name: 'Itens para mover' }).innerText()).includes('1x Água QA Troca')
  && flat(await mv.innerText()).includes('1 já pago fica nesta comanda'))
await mv.getByRole('checkbox', { name: /Água QA Troca/ }).check()
await mv.getByLabel('Para onde').selectOption({ label: 'Mesa 3' })
ok('prévia: mover a água que falta deixaria a conta igual ao pago (permitido)', await mv.getByRole('button', { name: 'Mover para Mesa 3' }).isEnabled())
await desk.keyboard.press('Escape')
ok('servidor: a água paga não sai (22023)', (await owner.rpc('move_table_items', { p_session: S2, p_items: [{ id: aguaItem.id, quantity: 2 }], p_target_session: S1 })).error?.code === '22023')
ok('servidor: correção abaixo do pago recusada (22023)', (await owner.rpc('correct_table_item', { p_item: aguaItem.id, p_quantity: 0, p_reason: 'teste' })).error?.code === '22023')
const fin1 = must(await owner.from('financial_transactions').select('id, order_id, table_payment_id').eq('tenant_id', TID), 'financeiro')
ok('Financeiro: só a receita do pagamento (nenhuma por rodada, nada duplicado)', fin1.length === fin0 + 1 && fin1.every((f) => !f.order_id && f.table_payment_id), JSON.stringify(fin1))

console.log('# Isolamento')
ok('outra loja não troca, não move e não corrige', !!(await other.rpc('transfer_session', { p_session: S1, p_tab_number: 99 })).error
  && !!(await other.rpc('move_table_items', { p_session: S1, p_items: [{ id: itemA.id, quantity: 1 }], p_target_tab_number: 99 })).error
  && !!(await other.rpc('correct_table_item', { p_item: itemA.id, p_quantity: 1, p_reason: 'outra loja' })).error)
ok('visitante não executa as funções novas', !!(await anon.rpc('transfer_session', { p_session: S1, p_tab_number: 99 })).error
  && !!(await anon.rpc('correct_table_item', { p_item: itemA.id, p_quantity: 1, p_reason: 'visitante' })).error)
ok('outra loja não vê os eventos desta', (must(await other.from('table_session_events').select('id').eq('tenant_id', TID), 'eventos')).length === 0)

console.log('# Encerramento: todas as comandas fechadas pelo fluxo normal')
for (const s of [S1, S2, S4, S15]) {
  for (const o of must(await owner.from('orders').select('id, status').eq('table_session_id', s).in('status', ['pending', 'confirmed', 'preparing']), 'rodadas')) {
    if (o.status !== 'preparing') must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'preparing' }), 'preparo')
    must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'ready' }), 'pronta')
  }
  const b = must(await owner.rpc('table_bill', { p_session: s }), 'conta')
  if (b.balance > 0) must(await owner.rpc('add_table_payment', { p_session: s, p_amount: b.balance, p_method: 'pix', p_tendered: null }), 'pagar saldo')
  const st = must(await owner.from('table_sessions').select('status').eq('id', s).single(), 'status').status
  if (st === 'open') must(await owner.rpc('settle_table', { p_session: s }), 'fechar')
}
ok('nenhuma comanda aberta ao final', (must(await owner.from('table_sessions').select('id').eq('tenant_id', TID).eq('status', 'open'), 'abertas')).length === 0)
ok('estoque final coerente: 50 − 3 chopes vendidos (2 na Mesa 3 + 1 na Comanda 15) = 47', await stock() === 47)

ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
