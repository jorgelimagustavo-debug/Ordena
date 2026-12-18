// E2E do ORDENA Insight (Radar) contra o backend REAL, em lojas de QA isoladas.
// Uso:
//   QA_OWNER_FILE=dono.json QA_OTHER_FILE=outra.json QA_OTHER_SLUG=<slug-qa-da-outra-loja> \
//   QA_KITCHEN_FILE=cozinha.json QA_ORDERS_ONLY_FILE=so-pedidos.json BASE_URL=http://localhost:4173 \
//     node scripts/e2e-insight.mjs <slug-qa> <pasta-capturas>
// Os .json são {email,password} de contas de QA (nunca versionar):
//   dono        → proprietário da loja <slug-qa> (loja nova, SEM pedidos hoje: os valores esperados são exatos)
//   outra       → proprietário de OUTRA loja de QA (isolamento: nada de uma loja aparece na outra)
//   cozinha     → membro da loja com o papel Cozinha (sem dashboard.view: não vê o Insight)
//   so-pedidos  → membro com um papel personalizado só com dashboard.view + orders.view (sem products.view)
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
const OTHER_SLUG = process.env.QA_OTHER_SLUG
for (const s of [SLUG, OTHER_SLUG]) if (!s || !/^(qa-|teste-)/.test(s) || s === 'morge') die(`slug fora do escopo de QA: ${s}`)
if (SLUG === OTHER_SLUG) die('as duas lojas precisam ser diferentes')
const read = (k) => (process.env[k] ? JSON.parse(fs.readFileSync(process.env[k], 'utf8')) : die(`defina ${k}`))
const qa = read('QA_OWNER_FILE'), other = read('QA_OTHER_FILE'), kitchen = read('QA_KITCHEN_FILE'), ordersOnly = read('QA_ORDERS_ONLY_FILE')
fs.mkdirSync(OUT, { recursive: true })

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (cred, what) => { const c = client(); if ((await c.auth.signInWithPassword(cred)).error) die(`login ${what}`); return c }
const owner = await signed(qa, 'do proprietário de QA'); const anon = client()
const ctx = async (c, slug) => (await c.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === slug)
const mem = await ctx(owner, SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const TID = mem.tenant_id
const otherOwner = await signed(other, 'da outra conta de QA')
const mem2 = await ctx(otherOwner, OTHER_SLUG)
if (!mem2 || !mem2.is_test || mem2.tenant_id === MORGE || mem2.tenant_id === TID) die('a outra loja precisa ser de teste, de outra conta')
const TID2 = mem2.tenant_id
const kitchenC = await signed(kitchen, 'da cozinha de QA'); const ordersOnlyC = await signed(ordersOnly, 'do perfil só pedidos')
for (const [c, w] of [[kitchenC, 'cozinha'], [ordersOnlyC, 'só pedidos']]) if (!(await ctx(c, SLUG))) die(`a conta ${w} precisa ser membro da loja`)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const RUN = String(Date.now() % 100000).padStart(5, '0')

console.log('# Preparação das duas lojas de QA (RLS de cada proprietário)')
const dash0 = must(await owner.rpc('dashboard_summary', { p_tenant: TID }), 'dashboard')
if (Number(dash0.today_orders) !== 0) die('a loja de QA já tem pedidos hoje; use uma loja nova')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  payment_methods: ['pix', 'cash'], estimated_minutes: 40 }).eq('tenant_id', TID).select(), 'configurações')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Radar QA' }).select().single(), 'categoria')
const tomorrow = new Date(Date.now() + 36 * 3600000).toISOString()
const P = must(await owner.from('products').insert([
  { tenant_id: TID, category_id: cat.id, name: `Burger Completo QA ${RUN}`, price: 20, description: 'Pão, carne e queijo.', image_path: `${TID}/qa-radar.png`, is_active: true },
  { tenant_id: TID, category_id: cat.id, name: `Sem Preco QA ${RUN}`, price: 0, description: 'Produto de teste.', image_path: `${TID}/qa-radar.png`, is_active: true },
  { tenant_id: TID, category_id: cat.id, name: `Sem Foto QA ${RUN}`, price: 8, description: 'Produto de teste.', is_active: true },
  { tenant_id: TID, category_id: cat.id, name: `Esgotado QA ${RUN}`, price: 9, description: 'Produto de teste.', image_path: `${TID}/qa-radar.png`, is_active: true, sold_out_until: tomorrow },
  { tenant_id: TID, category_id: cat.id, name: `Desativado QA ${RUN}`, price: 7, description: 'Produto de teste.', image_path: `${TID}/qa-radar.png`, is_active: false },
]).select('id, name'), 'produtos')
const pid = (prefix) => P.find((p) => p.name.startsWith(prefix)).id
// outra loja: um produto problemático e um pedido, que nunca podem aparecer no Radar da primeira
must(await otherOwner.from('tenant_settings').update({ is_open_override: true, accepts_pickup: true, min_order_value: 0, payment_methods: ['pix'], estimated_minutes: 1 })
  .eq('tenant_id', TID2).select(), 'configurações da outra loja')
const cat2 = must(await otherOwner.from('categories').insert({ tenant_id: TID2, name: 'Outra QA' }).select().single(), 'categoria da outra loja')
const P2 = must(await otherOwner.from('products').insert([
  { tenant_id: TID2, category_id: cat2.id, name: `Outra Loja Sem Preco ${RUN}`, price: 0, is_active: true },
  { tenant_id: TID2, category_id: cat2.id, name: `Outra Loja Lanche ${RUN}`, price: 15, is_active: true },
]).select('id, name'), 'produtos da outra loja')

let seq = 0
const place = async (slug, product, qty, name, pay = 'pix') => must(await anon.rpc('place_order', { p_slug: slug,
  p_items: [{ product_id: product, quantity: qty, addon_ids: [], notes: null }], p_zone_id: null, p_coupon_code: null,
  p_customer_name: `Cliente QA ${name}`, p_customer_phone: `(41) 9${String(++seq).padStart(3, '0')}-${RUN.slice(0, 4)}`,
  p_fulfillment: 'pickup', p_payment_method: pay, p_change_for: null, p_notes: null, p_address: null }), 'pedido')
const st = async (c, o, ...steps) => { for (const s of steps) must(await c.rpc('update_order_status', { p_order: o.order_id, p_status: s, p_note: s === 'cancelled' ? 'Teste' : null }), `status ${s}`) }
const burger = pid('Burger Completo'), noImg = pid('Sem Foto')
const A = await place(SLUG, burger, 2, 'Concluido')      // 40, entregue
const B = await place(SLUG, burger, 1, 'Preparando')     // 20, em preparo
const C = await place(SLUG, burger, 1, 'Pendente')       // 20, aguardando
const D = await place(SLUG, burger, 3, 'Cancelado')      // 60, cancelado (não entra no faturamento)
const E = await place(SLUG, noImg, 1, 'Sem Foto')        // 8, confirmado
await st(owner, A, 'confirmed', 'ready', 'delivered'); await st(owner, B, 'confirmed', 'preparing'); await st(owner, D, 'cancelled'); await st(owner, E, 'confirmed')
const X = await place(OTHER_SLUG, P2[1].id, 1, 'Outra Loja')
ok('5 pedidos na loja de QA e 1 na outra loja', [A, B, C, D, E, X].every((o) => o.number > 0))
const dash = must(await owner.rpc('dashboard_summary', { p_tenant: TID }), 'dashboard')
ok('servidor: 4 pedidos válidos, R$ 88 em vendas', Number(dash.today_orders) === 4 && Number(dash.today_sales) === 88, JSON.stringify([dash.today_orders, dash.today_sales]))

console.log('# Isolamento e permissões no banco (RLS)')
const cnt = async (c, table, tid) => { const r = await c.from(table).select('id', { count: 'exact', head: true }).eq('tenant_id', tid); return r.error ? `erro: ${r.error.message}` : r.count }
ok('outra loja não lê pedidos nem produtos desta loja', (await cnt(otherOwner, 'orders', TID)) === 0 && (await cnt(otherOwner, 'products', TID)) === 0)
ok('esta loja não lê pedidos nem produtos da outra', (await cnt(owner, 'orders', TID2)) === 0 && (await cnt(owner, 'products', TID2)) === 0)
ok('perfil só pedidos lê os pedidos, mas não os produtos', (await cnt(ordersOnlyC, 'orders', TID)) === 5 && (await cnt(ordersOnlyC, 'products', TID)) === 0)
ok('cozinha não lê a tabela de pedidos completa nem produtos', (await cnt(kitchenC, 'orders', TID)) === 0 && (await cnt(kitchenC, 'products', TID)) === 0)

const browser = await chromium.launch()
const errors = []
async function session(cred) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(cred.email); await p.getByLabel('Senha').fill(cred.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  return p
}
const tid = (p, id) => p.getByTestId(id)
const text = async (p, id) => flat(await tid(p, id).first().innerText().catch(() => ''))
const has = async (p, id) => (await tid(p, id).count()) > 0
const goInsight = async (p) => { await p.goto(`${BASE}/app/${SLUG}/insight`); await p.getByRole('heading', { name: 'ORDENA Insight' }).waitFor({ timeout: 20000 }) }

console.log('# Proprietário: tela ORDENA Insight')
const page = await session(qa)
await page.goto(`${BASE}/app/${SLUG}`)
ok('menu lateral tem "ORDENA Insight"', await page.getByRole('link', { name: 'ORDENA Insight' }).first().waitFor({ timeout: 20000 }).then(() => true, () => false))
await goInsight(page)
await tid(page, 'radar-day').waitFor({ timeout: 20000 })
ok('indicador de atrasados: 0 com tempo estimado de 40 min', /Pedidos atrasados 0\b/i.test(await text(page, 'radar-ind-late')), await text(page, 'radar-ind-late'))
ok('indicador de indisponíveis agora: 1 (esgotado hoje)', /Indisponíveis agora 1\b/i.test(await text(page, 'radar-ind-unavailable')), await text(page, 'radar-ind-unavailable'))
ok('indicador de cadastro incompleto: 2 de 5 produtos', /Cadastro incompleto 2\b.*de 5/i.test(await text(page, 'radar-ind-incomplete')), await text(page, 'radar-ind-incomplete'))
ok('faturamento hoje = vendas do servidor (R$ 88)', (await text(page, 'radar-ind-revenue')).includes(brl(Number(dash.today_sales))), await text(page, 'radar-ind-revenue'))
for (const k of ['products-price', 'products-unavailable', 'products-image', 'products-inactive']) ok(`alerta ${k}`, await has(page, `radar-alert-${k}`))
ok('alerta de preço é o primeiro (prioridade alta)', (await page.locator('[data-testid^="radar-alert-"]').first().getAttribute('data-testid')) === 'radar-alert-products-price')
ok('sem alerta de atraso nem de descrição', !(await has(page, 'radar-alert-orders-late')) && !(await has(page, 'radar-alert-orders-critical')) && !(await has(page, 'radar-alert-products-description')))
const prodRows = flat(await page.locator('[data-testid="radar-product"]').allInnerTexts().then((a) => a.join(' | ')))
ok('lista de produtos: sem preço, sem foto, esgotado e desativado', [`Sem Preco QA ${RUN}`, `Sem Foto QA ${RUN}`, `Esgotado QA ${RUN}`, `Desativado QA ${RUN}`].every((n) => prodRows.includes(n)), prodRows)
ok('produto completo não aparece na lista', !prodRows.includes(`Burger Completo QA ${RUN}`))
ok('resumo: 5 recebidos (1 cancelado)', (await text(page, 'radar-day-received')) === '5' && flat(await tid(page, 'radar-day').innerText()).includes('1 cancelado'))
ok('resumo: 1 concluído', (await text(page, 'radar-day-completed')) === '1')
ok('resumo: faturamento registrado R$ 88', (await text(page, 'radar-day-revenue')) === brl(88), await text(page, 'radar-day-revenue'))
ok('resumo: mais vendido = Burger (4 unidades válidas)', (await text(page, 'radar-day-top')) === `Burger Completo QA ${RUN}` && flat(await tid(page, 'radar-day').innerText()).includes('4 unidades'))
const main0 = flat(await page.locator('main').innerText())
ok('nada da outra loja aparece', !main0.includes('Outra Loja'))
await page.screenshot({ path: `${OUT}/01-insight.png`, fullPage: true })

console.log('# Editar produto pelo Radar')
await page.getByRole('link', { name: `Editar Sem Preco QA ${RUN}` }).click()
await page.waitForURL((u) => u.pathname.endsWith('/cardapio'), { timeout: 15000 })
const dlg = page.getByRole('dialog')
await dlg.waitFor({ timeout: 15000 }).catch(() => {})
ok('"Editar" abre a edição do produto certo', (await dlg.getByRole('heading').first().innerText().catch(() => '')).includes('Editar produto')
  && (await dlg.getByLabel('Nome').inputValue().catch(() => '')) === `Sem Preco QA ${RUN}`)
ok('parâmetro ?produto sai da URL', !page.url().includes('produto='))
await page.screenshot({ path: `${OUT}/02-editar-produto.png` })
await page.keyboard.press('Escape')

console.log('# Atualização sem recarregar (tempo real)')
await goInsight(page)
await tid(page, 'radar-day').waitFor({ timeout: 20000 })
const nav0 = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin)
const F = await place(SLUG, burger, 1, 'Tempo Real')
await page.waitForFunction(() => document.querySelector('[data-testid="radar-day-received"]')?.textContent === '6', null, { timeout: 30000 }).catch(() => {})
ok('pedido novo entra no resumo sem recarregar a página', (await text(page, 'radar-day-received')) === '6'
  && (await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin)) === nav0, await text(page, 'radar-day-received'))

console.log('# Pedidos atrasados (tempo estimado de 1 min)')
must(await owner.from('tenant_settings').update({ estimated_minutes: 1 }).eq('tenant_id', TID).select(), 'estimativa de teste')
const oldest = Date.parse(must(await owner.from('orders').select('created_at').eq('id', F.order_id).single(), 'pedido F').created_at)
await page.waitForTimeout(Math.max(0, oldest + 62000 - Date.now()))
await page.getByRole('button', { name: 'Atualizar o Radar' }).click()
await page.waitForFunction(() => /Pedidos atrasados [1-9]/i.test(document.querySelector('[data-testid="radar-ind-late"]')?.textContent?.replace(/\s+/g, ' ') ?? ''), null, { timeout: 40000 }).catch(() => {})
const lateRows = await page.locator('[data-testid="radar-late-order"]').allInnerTexts()
const lateNums = lateRows.map((t) => Number(/Pedido #(\d+)/.exec(t)?.[1])).sort((a, b) => a - b)
const expected = [B, C, E, F].map((o) => o.number).sort((a, b) => a - b)
ok('atrasados = só os pedidos em aberto (B, C, E, F); concluído e cancelado ficam de fora', JSON.stringify(lateNums) === JSON.stringify(expected), JSON.stringify({ lateNums, expected }))
ok('indicador mostra 4 atrasados', /Pedidos atrasados 4\b/i.test(await text(page, 'radar-ind-late')), await text(page, 'radar-ind-late'))
ok('alerta de atraso aparece no Radar', (await has(page, 'radar-alert-orders-late')) || (await has(page, 'radar-alert-orders-critical')))
ok('texto do atraso usa o tempo previsto', lateRows.some((t) => /Atrasado \d+ min · previsto 1 min/.test(flat(t))), lateRows[0])
await page.screenshot({ path: `${OUT}/03-atrasados.png`, fullPage: true })
await page.getByRole('link', { name: `Abrir o pedido #${C.number}` }).click()
await page.waitForURL((u) => u.pathname.endsWith('/pedidos'), { timeout: 15000 })
await page.getByRole('dialog').waitFor({ timeout: 15000 }).catch(() => {})
ok('"Abrir" abre a janela do pedido certo', (await page.getByRole('dialog').getByRole('heading').first().innerText().catch(() => '')).includes(`Pedido #${C.number}`))
ok('parâmetro ?pedido sai da URL', !page.url().includes('pedido='))
await page.screenshot({ path: `${OUT}/04-abrir-pedido.png` })
await page.keyboard.press('Escape')
// pedido de outra loja pelo link direto: ignorado (a RLS não devolve nada)
await page.goto(`${BASE}/app/${SLUG}/pedidos?pedido=${X.order_id}`)
await page.getByRole('heading', { name: 'Pedidos' }).first().waitFor({ timeout: 15000 }).catch(() => {})
await page.waitForTimeout(1500)
ok('link com pedido de outra loja não abre nada', (await page.getByRole('dialog').count()) === 0 && !page.url().includes('pedido='))

console.log('# Início: cartão compacto do Radar')
await page.goto(`${BASE}/app/${SLUG}`)
await page.getByText('ORDENA Radar').first().waitFor({ timeout: 20000 }).catch(() => {})
ok('Início mostra o cartão ORDENA Radar com até 3 alertas', (await page.locator('[data-testid^="radar-alert-"]').count()) === 3)
ok('cartão leva ao ORDENA Insight', (await page.getByRole('link', { name: 'Abrir o ORDENA Insight' }).getAttribute('href'))?.endsWith('/insight'))
await page.screenshot({ path: `${OUT}/05-inicio.png` })

console.log('# Perfil só pedidos (sem products.view)')
const po = await session(ordersOnly)
await goInsight(po)
await tid(po, 'radar-ind-late').waitFor({ timeout: 20000 }).catch(() => {})
ok('vê atrasados e faturamento', (await has(po, 'radar-ind-late')) && (await has(po, 'radar-ind-revenue')))
ok('não vê indicadores, alertas nem lista de produtos', !(await has(po, 'radar-ind-incomplete')) && !(await has(po, 'radar-product'))
  && (await po.locator('[data-testid^="radar-alert-products"]').count()) === 0)
await po.screenshot({ path: `${OUT}/06-so-pedidos.png`, fullPage: true })

console.log('# Cozinha (sem dashboard.view)')
const pk = await session(kitchen)
await pk.goto(`${BASE}/app/${SLUG}/cozinha`).catch(() => {})
await pk.waitForTimeout(1500)
ok('menu da cozinha não tem "ORDENA Insight"', (await pk.getByRole('link', { name: 'ORDENA Insight' }).count()) === 0)
await pk.goto(`${BASE}/app/${SLUG}/insight`)
await pk.waitForTimeout(2500)
const kt = flat(await pk.locator('body').innerText())
ok('acesso direto ao /insight é negado e nada é mostrado', !(await has(pk, 'radar-ind-late')) && !kt.includes(`Sem Preco QA ${RUN}`), kt.slice(0, 200))

console.log('# Outra loja tentando abrir o Insight desta')
const px = await session(other)
await px.goto(`${BASE}/app/${SLUG}/insight`)
await px.waitForTimeout(3000)
const xt = flat(await px.locator('body').innerText())
ok('outra conta não vê nada desta loja', !(await has(px, 'radar-day')) && !xt.includes(`Burger Completo QA ${RUN}`) && !xt.includes(`Sem Preco QA ${RUN}`), xt.slice(0, 200))
await px.goto(`${BASE}/app/${OTHER_SLUG}/insight`)
await tid(px, 'radar-day').waitFor({ timeout: 20000 }).catch(() => {})
const xt2 = flat(await px.locator('main').innerText())
ok('no Insight da outra loja: só os dados dela', (await text(px, 'radar-day-received')) === '1' && xt2.includes(`Outra Loja Sem Preco ${RUN}`) && !xt2.includes(`Burger Completo QA ${RUN}`), xt2.slice(0, 300))

must(await owner.from('tenant_settings').update({ estimated_minutes: 40 }).eq('tenant_id', TID).select(), 'estimativa original')
ok('nenhum erro de JavaScript nas páginas', errors.length === 0, errors.slice(0, 3))
await browser.close()
console.log(`\n${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
