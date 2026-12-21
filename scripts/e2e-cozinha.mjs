// E2E da cozinha e impressão das comandas (ORDENA Comandas fase 4, migração 0046) contra o backend LOCAL, em lojas de QA
// isoladas: garçom no celular lança rodadas, imprime só os itens novos (80 mm e 58 mm), usa a impressão automática ao enviar,
// reimprime uma rodada e marca "Entregue ao cliente"; dono no computador imprime a comanda numerada; Cozinha segue na fila
// sem imprimir pela comanda; ticket sem telefone nem preço; linha do tempo com quem imprimiu e quem entregou; isolamento.
// Uso: QA_OWNER_FILE=dono.json QA_WAITER_FILE=garcom.json QA_KITCHEN_FILE=cozinha.json QA_OTHER_FILE=dono-outra.json \
//      BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-cozinha.mjs <slug-qa> <slug-outra> <pasta-capturas>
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
const OWNER = cred('QA_OWNER_FILE'), WAI = cred('QA_WAITER_FILE'), KIT = cred('QA_KITCHEN_FILE'), OTH = cred('QA_OTHER_FILE')
for (const c of [OWNER, WAI, KIT, OTH]) if (!/^qa\..*@ordena\.test$/.test(c.email)) die('contas precisam ser de QA')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (c, what) => { const x = client(); if ((await x.auth.signInWithPassword(c)).error) die(`login ${what}`); return x }
const owner = await signed(OWNER, 'dono'), wai = await signed(WAI, 'garçom'), kit = await signed(KIT, 'cozinha'), other = await signed(OTH, 'outra loja')
const anon = client()
const tenantOf = async (c, slug) => {
  const m = (await c.rpc('get_my_context')).data?.memberships?.find((x) => x.slug === slug)
  if (!m || !m.is_test || m.tenant_id === MORGE) die(`a loja ${slug} precisa ser de teste e pertencer à conta de QA`)
  return m.tenant_id
}
const TID = await tenantOf(owner, SLUG)
await tenantOf(other, OTHER)
const WAI_ID = (await wai.auth.getUser()).data.user.id

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 400)) } return v }

console.log('# Preparação (loja de QA, RLS do proprietário)')
if ((must(await owner.from('dining_tables').select('id').eq('tenant_id', TID), 'mesas')).length) die('a loja de QA já tem mesas: provisione uma loja nova')
must(await owner.from('tenant_settings').update({ min_order_value: 0, payment_methods: ['pix', 'cash'], is_open_override: null }).eq('tenant_id', TID).select(), 'configurações')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Cozinha QA' }).select().single(), 'categoria')
const prod = async (name, price) => must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name, price, is_active: true }).select().single(), name)
const burger = await prod('Burger QA Cozinha', 32)
await prod('Suco QA Cozinha', 9) // usado pelo nome nas rodadas
const fritas = await prod('Fritas QA Cozinha', 18)
const tables = must(await owner.from('dining_tables').insert([1, 2].map((n) => ({ tenant_id: TID, label: `Mesa ${n}`, sort_order: n, capacity: 4 }))).select('id, label'), 'mesas')
const T = Object.fromEntries(tables.map((x) => [x.label, x.id]))
const fin0 = (must(await owner.from('financial_transactions').select('id').eq('tenant_id', TID), 'financeiro')).length
const waiPerms = must(await wai.rpc('get_my_permissions', { p_tenant: TID }), 'permissões do garçom')
ok('garçom: continua só com ver e lançar nas mesas (sem Financeiro nem clientes)', JSON.stringify([...waiPerms].sort()) === JSON.stringify(['tables.create', 'tables.view']), JSON.stringify(waiPerms))
const S1 = must(await wai.rpc('open_service', { p_tenant: TID, p_table: T['Mesa 1'], p_guests: 2, p_customer_name: 'Ana Paula Cozinha', p_customer_phone: '41977776666' }), 'abrir Mesa 1').session_id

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
const card = (page, list, label) => page.getByRole('list', { name: list }).getByRole('button', { name: new RegExp(`^${label},`) })
const shot = async (page, name) => { await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false }) }
const toMesas = async (page) => { await page.goto(`${BASE}/app/${SLUG}/mesas`); await page.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 }) }
const openSession = async (page, list, label) => {
  await card(page, list, label).click()
  const d = page.getByRole('dialog', { name: label, exact: true })
  await d.getByTestId('total-mesa').waitFor({ timeout: 15000 })
  return d
}
const frameText = (page) => page.evaluate(() => (document.getElementById('ordena-print-frame')?.contentDocument?.body?.innerText ?? '').replace(/[\s\u00a0\u202f]+/g, ' '))
const frameHtml = (page) => page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.documentElement?.outerHTML ?? '')
const ticketShot = async (page, name) => {
  const html = await frameHtml(page)
  const pg = await browser.newPage({ viewport: { width: 340, height: 400 }, deviceScaleFactor: 2 })
  await pg.setContent(html); await pg.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }); await pg.close()
}
const prints = (page) => page.evaluate(() => window.__prints.length)
const lastPrint = (page) => page.evaluate(() => window.__prints.at(-1))
const events = async (s, kind) => must(await owner.from('table_session_events').select('kind, data, actor_id').eq('session_id', s).eq('kind', kind).order('id'), 'eventos')
const prints0 = async () => (must(await owner.from('table_round_prints').select('order_id, kind, printed_by').eq('tenant_id', TID), 'impressões'))
async function launch(page, dialog, product, n = 1, auto = null) {
  await dialog.getByRole('button', { name: 'Lançar itens' }).click()
  const c = page.getByRole('dialog', { name: /^Lançar na / })
  await c.getByRole('list', { name: 'Cardápio' }).waitFor({ timeout: 15000 })
  for (let i = 0; i < n; i++) await c.getByRole('list', { name: 'Cardápio' }).getByRole('button', { name: new RegExp(product) }).first().click()
  if (auto !== null) {
    const box = c.getByRole('checkbox', { name: /Imprimir para a cozinha ao enviar/ })
    if (await box.isChecked() !== auto) await box.click()
  }
  return c
}

console.log('# Garçom no celular: lança a rodada 1 e imprime só os itens novos (80 mm)')
const phoneW = await open({ ...devices['iPhone 13'] }, WAI)
await toMesas(phoneW)
let wd = await openSession(phoneW, 'Mesas do salão', 'Mesa 1')
let c = await launch(phoneW, wd, 'Burger QA Cozinha', 2)
ok('no lançamento: impressão automática desligada por padrão', !(await c.getByRole('checkbox', { name: /Imprimir para a cozinha ao enviar/ }).isChecked()))
await c.getByLabel('Observação da rodada (opcional)').fill('Sem cebola em um deles')
await c.getByRole('button', { name: /^Enviar para a cozinha/ }).click()
ok('rodada 1 enviada', await toast(phoneW, 'Rodada enviada para a cozinha'))
ok('sem impressão automática: nada foi para a impressora', await prints(phoneW) === 0)
const bar = wd.getByRole('region', { name: 'Impressão para a cozinha' })
ok('aviso "1 rodada nova sem impressão" na comanda', await until(async () => flat(await bar.innerText()).includes('1 rodada nova sem impressão')))
ok('rodada 1 marcada como ainda não impressa', flat(await wd.getByRole('list', { name: 'Rodadas da mesa' }).innerText()).includes('Ainda não impressa para a cozinha'))
await shot(phoneW, '01-garcom-rodada-nova')
await bar.getByRole('button', { name: 'Imprimir itens novos' }).click()
ok('impressão enviada: "Rodada 1 de Mesa 1 enviada para a impressora"', await toast(phoneW, 'Rodada 1 de Mesa 1 enviada para a impressora'))
let tk = await until(async () => { const t = await frameText(phoneW); return t.includes('RODADA 1') ? t : null })
const r1 = must(await owner.from('orders').select('id, number').eq('table_session_id', S1).order('created_at').limit(1).single(), 'rodada 1')
ok('ticket: mesa em destaque, rodada e pedido, responsável, cliente pelo primeiro nome',
  !!tk && tk.includes('MESA 1') && tk.includes(`RODADA 1 · Pedido #${r1.number}`) && tk.includes('Atendimento: QA waiter') && tk.includes('Cliente: Ana') && tk.includes('COZINHA'), tk)
ok('ticket: itens e observação da rodada', !!tk && tk.includes('2x Burger QA Cozinha') && tk.includes('OBS. DA RODADA: Sem cebola em um deles'), tk)
ok('ticket: sem telefone, sobrenome nem preço', !!tk && !tk.includes('77776666') && !tk.includes('Paula') && !tk.includes('R$'), tk)
ok('impressora: 80 mm (padrão da loja), tipo cozinha', JSON.stringify(await lastPrint(phoneW)) === JSON.stringify({ kind: 'kitchen', paper: '80mm', copies: 1, reprint: false })
  && (await frameHtml(phoneW)).includes('size:80mm'), JSON.stringify(await lastPrint(phoneW)))
ok('aviso some depois de imprimir e a rodada mostra "Impressa às … · QA waiter"', await until(async () => await bar.count() === 0)
  && await until(async () => /Impressa às \d\d:\d\d · QA waiter/.test(flat(await wd.getByRole('list', { name: 'Rodadas da mesa' }).innerText()))))
await shot(phoneW, '02-garcom-impressa')
await ticketShot(phoneW, 'ticket-80mm-rodada-1')
let pr = await prints0()
ok('banco: impressão registrada com quem imprimiu', pr.length === 1 && pr[0].order_id === r1.id && pr[0].kind === 'printed' && pr[0].printed_by === WAI_ID, JSON.stringify(pr))

console.log('# Rodada 2 com impressão automática: sai só o que é novo')
c = await launch(phoneW, wd, 'Suco QA Cozinha', 3, true)
await shot(phoneW, '03-garcom-impressao-automatica')
await c.getByRole('button', { name: /^Enviar para a cozinha/ }).click()
ok('rodada 2 enviada e impressa na hora', await toast(phoneW, 'Rodada 2 de Mesa 1 enviada para a impressora'))
tk = await until(async () => { const t = await frameText(phoneW); return t.includes('RODADA 2') ? t : null })
ok('ticket da rodada 2: só os 3 sucos (nada do burger da rodada 1)', !!tk && tk.includes('3x Suco QA Cozinha') && !tk.includes('Burger') && !tk.includes('RODADA 1'), tk)
ok('preferência guardada neste aparelho', await phoneW.evaluate((tid) => localStorage.getItem(`ordena:kitchen-auto-print:${tid}`), TID) === '1')
ok('nenhuma rodada pendente', (must(await wai.rpc('round_service_state', { p_session: S1 }), 'situação')).every((s) => !s.kitchen_pending))
ok('imprimir de novo sem nada novo não manda nada', (must(await wai.rpc('kitchen_print_rounds', { p_session: S1 }), 'vazio')).rounds.length === 0)

console.log('# Rodada 3 lançada em outro aparelho: impressão em 58 mm')
must(await owner.rpc('add_table_round', { p_session: S1, p_items: [{ product_id: fritas.id, quantity: 1, addon_ids: [] }] }), 'rodada 3')
await phoneW.keyboard.press('Escape')
await phoneW.reload(); await phoneW.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
wd = await openSession(phoneW, 'Mesas do salão', 'Mesa 1')
const bar3 = wd.getByRole('region', { name: 'Impressão para a cozinha' })
ok('aviso mostra só a rodada 3', await until(async () => flat(await bar3.innerText()).includes('Rodada 3: só estes itens vão para o papel.')))
await bar3.getByRole('group', { name: 'Bobina' }).getByRole('button', { name: '58 mm' }).click()
const n0 = await prints(phoneW)
await bar3.getByRole('button', { name: 'Imprimir itens novos' }).click()
ok('rodada 3 impressa', await toast(phoneW, 'Rodada 3 de Mesa 1 enviada para a impressora'))
await until(async () => await prints(phoneW) > n0)
tk = await frameText(phoneW)
ok('58 mm: bobina escolhida, ticket só com as fritas e responsável QA waiter, lançada pelo dono',
  (await lastPrint(phoneW))?.paper === '58mm' && (await frameHtml(phoneW)).includes('size:58mm') && tk.includes('1x Fritas QA Cozinha') && !tk.includes('Suco')
  && tk.includes('Atendimento: QA waiter') && /Lançada por: \S/.test(tk), tk)
await shot(phoneW, '04-garcom-58mm')
await ticketShot(phoneW, 'ticket-58mm-rodada-3')

console.log('# Reimpressão de uma rodada')
await wd.getByRole('button', { name: 'Reimprimir rodada 1 para a cozinha' }).click()
ok('rodada 1 reenviada', await toast(phoneW, 'Rodada 1 de Mesa 1 reenviada para a impressora'))
tk = await until(async () => { const t = await frameText(phoneW); return t.includes('REIMPRESSÃO') ? t : null })
ok('ticket marcado como REIMPRESSÃO, só a rodada 1', !!tk && tk.includes('RODADA 1') && tk.includes('2x Burger QA Cozinha') && !tk.includes('Suco') && (await lastPrint(phoneW))?.reprint === true, tk)
pr = await prints0()
ok('banco: 3 rodadas impressas, sem duplicar a reimpressão', pr.length === 3, JSON.stringify(pr))
const ev = await events(S1, 'kitchen_printed')
ok('linha do tempo: 4 impressões (1, 2, 3 e reimpressão da 1), todas pelo garçom',
  JSON.stringify(ev.map((e) => [e.data.rounds, e.data.reprint])) === JSON.stringify([[[1], false], [[2], false], [[3], false], [[1], true]]) && ev.every((e) => e.actor_id === WAI_ID), JSON.stringify(ev))

console.log('# Entregue ao cliente')
const rounds = must(await owner.from('orders').select('id, number').eq('table_session_id', S1).order('created_at'), 'rodadas')
ok('rodada na cozinha não tem "Entregue ao cliente"', await wd.getByRole('button', { name: 'Entregue ao cliente' }).count() === 0)
ok('servidor: rodada que não está pronta não é entregue (22023)', (await wai.rpc('serve_table_round', { p_order: rounds[0].id })).error?.code === '22023')
for (const o of rounds.slice(0, 2)) {
  must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'preparing' }), 'preparo')
  must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'ready' }), 'pronta')
}
await phoneW.keyboard.press('Escape')
await phoneW.reload(); await phoneW.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
wd = await openSession(phoneW, 'Mesas do salão', 'Mesa 1')
ok('rodadas prontas mostram "Entregue ao cliente"', await until(async () => await wd.getByRole('button', { name: 'Entregue ao cliente' }).count() === 2))
await shot(phoneW, '05-garcom-entregar')
await wd.getByRole('button', { name: 'Entregue ao cliente' }).first().click()
ok('toast "Rodada entregue ao cliente"', await toast(phoneW, 'Rodada entregue ao cliente'))
ok('rodada 1 mostra "Entregue ao cliente às … · QA waiter"', await until(async () => /Entregue ao cliente às \d\d:\d\d · QA waiter/.test(flat(await wd.getByRole('list', { name: 'Rodadas da mesa' }).innerText()))))
const sv = await events(S1, 'round_served')
ok('banco: evento de entrega com quem marcou, número da rodada e do pedido', sv.length === 1 && sv[0].actor_id === WAI_ID && sv[0].data.round === 1
  && sv[0].data.number === rounds[0].number && sv[0].data.order_id === rounds[0].id, JSON.stringify(sv))
await wd.getByText('Histórico da comanda').click()
const hist = flat(await wd.getByRole('list', { name: 'Histórico da comanda' }).innerText())
ok('histórico na tela: impressão, reimpressão e entrega', hist.includes('Rodada 1 impressa para a cozinha') && hist.includes('Rodada 1 reimpressa para a cozinha')
  && hist.includes(`Rodada 1 (#${rounds[0].number}) entregue ao cliente`), hist)
await shot(phoneW, '06-garcom-historico')
ok('garçom: telefone do cliente não aparece na comanda', !flat(await wd.innerText()).includes('77776666'))
ok('garçom: não lê pagamentos nem financeiro', (must(await wai.from('table_payments').select('id').eq('tenant_id', TID), 'p')).length === 0
  && (must(await wai.from('financial_transactions').select('id').eq('tenant_id', TID), 'f')).length === 0)
ok('garçom: não grava direto no registro de impressões', !!(await wai.from('table_round_prints').insert({ tenant_id: TID, order_id: rounds[2].id })).error)

console.log('# Dono no computador: comanda numerada')
const S7 = must(await owner.rpc('open_tab', { p_tenant: TID, p_number: 7 }), 'Comanda 07').session_id
must(await owner.rpc('add_table_round', { p_session: S7, p_items: [{ product_id: burger.id, quantity: 1, addon_ids: [] }] }), 'rodada da comanda')
const desk = await open({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 }, OWNER)
await toMesas(desk)
const dd = await openSession(desk, 'Comandas abertas', 'Comanda 07')
await dd.getByRole('region', { name: 'Impressão para a cozinha' }).getByRole('button', { name: 'Imprimir itens novos' }).click()
ok('Comanda 07 impressa', await toast(desk, 'Rodada 1 de Comanda 07 enviada para a impressora'))
tk = await until(async () => { const t = await frameText(desk); return t.includes('COMANDA 07') ? t : null })
ok('ticket destaca COMANDA 07, rodada 1 e o responsável', !!tk && tk.includes('RODADA 1') && tk.includes('1x Burger QA Cozinha') && /Atendimento: \S/.test(tk) && !tk.includes('Cliente:'), tk)
await shot(desk, '07-dono-comanda-numerada')

console.log('# Cozinha: fila igual, sem imprimir pela comanda')
const kitPage = await open({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }, KIT)
await kitPage.goto(`${BASE}/app/${SLUG}/cozinha`)
await kitPage.getByRole('heading', { name: 'Cozinha', level: 1 }).waitFor({ timeout: 20000 })
ok('fila da cozinha mostra a rodada das fritas da Mesa 1 e a Comanda 07', await until(async () => { const t = flat(await kitPage.locator('main').innerText()); return t.includes('Mesa 1') && t.includes('Comanda 07') && t.includes('Fritas QA Cozinha') }))
await shot(kitPage, '08-cozinha-fila')
ok('servidor: cozinha não imprime pela comanda nem vê a situação (42501)', (await kit.rpc('kitchen_print_rounds', { p_session: S1 })).error?.code === '42501'
  && (await kit.rpc('round_service_state', { p_session: S1 })).error?.code === '42501')
ok('servidor: cozinha não marca entrega ao cliente (42501)', (await kit.rpc('serve_table_round', { p_order: rounds[1].id })).error?.code === '42501')

console.log('# Isolamento')
ok('outra loja não imprime, não vê a situação e não lê impressões', !!(await other.rpc('kitchen_print_rounds', { p_session: S1 })).error
  && !!(await other.rpc('round_service_state', { p_session: S1 })).error
  && (must(await other.from('table_round_prints').select('id').eq('tenant_id', TID), 'impressões')).length === 0)
ok('visitante não executa as funções novas', !!(await anon.rpc('kitchen_print_rounds', { p_session: S1 })).error && !!(await anon.rpc('round_service_state', { p_session: S1 })).error)

console.log('# Encerramento: comandas fechadas pelo fluxo normal')
for (const s of [S1, S7]) {
  for (const o of must(await owner.from('orders').select('id, status').eq('table_session_id', s).in('status', ['pending', 'confirmed', 'preparing']), 'rodadas')) {
    if (o.status !== 'preparing') must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'preparing' }), 'preparo')
    must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'ready' }), 'pronta')
  }
  const b = must(await owner.rpc('table_bill', { p_session: s }), 'conta')
  if (b.balance > 0) must(await owner.rpc('add_table_payment', { p_session: s, p_amount: b.balance, p_method: 'pix', p_tendered: null }), 'pagar saldo')
  must(await owner.rpc('settle_table', { p_session: s }), 'fechar')
}
ok('fechamento entrega as rodadas prontas sem um evento por rodada', (await events(S1, 'round_served')).length === 1)
const st = must(await owner.rpc('round_service_state', { p_session: S1 }), 'situação final')
ok('situação final: todas entregues, a 1 pelo garçom e as outras no fechamento', st.every((s) => s.status === 'delivered')
  && st[0].served_note === 'Rodada servida na mesa' && st.slice(1).every((s) => s.served_note === 'Conta da mesa fechada'), JSON.stringify(st))
ok('nenhuma comanda aberta ao final', (must(await owner.from('table_sessions').select('id').eq('tenant_id', TID).eq('status', 'open'), 'abertas')).length === 0)
const fin1 = must(await owner.from('financial_transactions').select('id, order_id, table_payment_id').eq('tenant_id', TID), 'financeiro')
ok('Financeiro: só as receitas dos 2 pagamentos (impressão e entrega não geram lançamento)', fin1.length === fin0 + 2 && fin1.every((f) => !f.order_id && f.table_payment_id), JSON.stringify(fin1))

ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
