// E2E de "Pausar a loja agora" e "Esgotado hoje" (migração 0033) contra o backend REAL, numa loja de QA isolada:
// painel (pausar/retomar, esgotou/voltou), vitrine (aviso e bloqueio) e "Pedir de novo".
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://localhost:4173 node scripts/e2e-pause.mjs <slug-qa> <pasta-capturas>
// dono.json: {email,password} de uma conta de QA (nunca versionar).
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const TID = mem.tenant_id

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')

console.log('# Preparação da loja de QA (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: null, opening_hours: {}, accepts_pickup: true, accepts_delivery: false,
  min_order_value: 0, payment_methods: ['pix'], storefront_published: true }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.rpc('set_store_pause', { p_tenant: TID, p_minutes: 0 }), 'sem pausa no início')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Pausa QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Pausa QA' }).select().single(), 'categoria')
const prod = async (name, price) => (must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', name), name))[0]
  ?? must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name, price, is_active: true }).select().single(), name)
const PZ = await prod('Pizza QA Pausa', 40); const SC = await prod('Suco QA Pausa', 8)
let CB = (must(await owner.from('combos').select('id').eq('tenant_id', TID).eq('name', 'Combo QA Pausa'), 'combo'))[0]
if (!CB) {
  CB = must(await owner.from('combos').insert({ tenant_id: TID, name: 'Combo QA Pausa', price: 45, is_active: true }).select().single(), 'combo')
  must(await owner.from('combo_items').insert({ tenant_id: TID, combo_id: CB.id, product_id: PZ.id, quantity: 1 }), 'item do combo')
}
for (const [p, c] of [[PZ.id, null], [SC.id, null], [null, CB.id]])
  must(await owner.rpc('set_sold_out_today', { p_tenant: TID, p_product: p, p_combo: c, p_sold_out: false }), 'disponível no início')
const sf0 = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
ok('vitrine aberta e sem pausa no início', sf0.is_open === true && sf0.paused === false)
const RUN = String(Date.now() % 10000).padStart(4, '0')
const tryOrder = async (item) => anon.rpc('place_order', { p_slug: SLUG, p_customer_name: 'Cliente QA Pausa', p_customer_phone: `(41) 9${RUN}-${String(Math.floor(Math.random() * 9000) + 1000)}`,
  p_fulfillment: 'pickup', p_payment_method: 'pix', p_items: [item], p_address: null, p_zone_id: null, p_change_for: null, p_notes: null, p_coupon_code: null })
const placed = []

const browser = await chromium.launch()
const errors = []
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) }) }
const panel = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage(); watch(panel)
// visitante com um pedido anterior guardado no aparelho (formato de lib/deviceOrders), para o "Pedir de novo"
const tok = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const deviceOrder = (n, items) => ({ token: tok(n), number: n, store_slug: SLUG, store_name: 'Loja QA', placed_at: new Date().toISOString(),
  total: 100, fulfillment: 'pickup', items })
const line = (o) => ({ name: 'X', unit: 0, quantity: 1, addon_ids: [], addon_names: [], notes: '', ...o })
const vctx = await browser.newContext({ ...devices['iPhone 13'] })
await vctx.addInitScript(([key, orders]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(orders)) }, ['ordena:pedidos', [
  deviceOrder(901, [line({ product_id: PZ.id, name: 'Pizza QA Pausa', unit: 40 }), line({ product_id: SC.id, name: 'Suco QA Pausa', unit: 8 })]),
  deviceOrder(902, [line({ combo_id: CB.id, name: 'Combo QA Pausa', unit: 45 }), line({ product_id: PZ.id, name: 'Pizza QA Pausa', unit: 40 })]),
]])
const visit = await vctx.newPage(); watch(visit)
const openStore = async (q = '') => { await visit.goto(`${BASE}/${SLUG}${q}`); await visit.getByRole('heading', { level: 1 }).waitFor({ timeout: 20000 }) }
const reorderDialog = async (n) => { await openStore(`?repetir=${tok(n)}`); const d = visit.getByRole('dialog'); await d.waitFor({ timeout: 15000 }); return d }

console.log('# Painel: pausar pedidos')
await panel.goto(`${BASE}/entrar`)
await panel.getByLabel('E-mail').fill(qa.email); await panel.getByLabel('Senha').fill(qa.password)
await panel.getByRole('button', { name: 'Entrar' }).click()
await panel.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await panel.goto(`${BASE}/app/${SLUG}/pedidos`)
await panel.getByRole('button', { name: 'Pausar pedidos' }).click()
const pd = panel.getByRole('dialog', { name: 'Pausar pedidos da loja' })
ok('opções de pausa: 15 min, 30 min, 1 hora, até eu retomar', (await pd.getByRole('button').allInnerTexts()).filter((x) => /minutos|hora|retomar/.test(x)).length === 4)
ok('explica que balcão, impressão e WhatsApp seguem normais', flat(await pd.innerText()).includes('Pedidos já recebidos, pedidos do balcão, impressão e WhatsApp continuam normais'))
await pd.getByRole('button', { name: '15 minutos' }).click()
await panel.getByText('Loja pausada: a vitrine não aceita novos pedidos').waitFor({ timeout: 10000 })
const banner = panel.getByRole('status').filter({ hasText: 'Loja pausada' })
ok('aviso fixo "Loja pausada até HH:MM"', /Loja pausada até \d{2}:\d{2}\./.test(flat(await banner.innerText())), await banner.innerText())
ok('botão "Pausar pedidos" some durante a pausa', !(await panel.getByRole('button', { name: 'Pausar pedidos' }).count()))
const st = must(await owner.from('tenant_settings').select('paused_until').eq('tenant_id', TID).single(), 'pausa')
const mins = (Date.parse(st.paused_until) - Date.now()) / 60000
ok('pausa gravada para ~15 min', mins > 13 && mins <= 15.1, mins)
await panel.screenshot({ path: `${OUT}/01-painel-pausada.png` })

console.log('# Vitrine com a loja pausada')
await openStore()
const head = flat(await visit.locator('header').innerText())
ok('selo "Pausada agora"', head.includes('Pausada agora'), head.slice(0, 200))
ok('aviso claro com o horário de volta', /A loja pausou os pedidos por alguns instantes e volta a receber às \d{2}:\d{2}\./.test(head), head)
await visit.screenshot({ path: `${OUT}/02-vitrine-pausada.png` })
await visit.getByRole('button', { name: /Pizza QA Pausa/ }).first().click()
const pm = visit.getByRole('dialog')
ok('produto: adicionar bloqueado com o aviso da pausa', flat(await pm.innerText()).includes('A loja não está recebendo pedidos agora. A loja pausou os pedidos por alguns instantes e volta a receber às'), flat(await pm.innerText()).slice(0, 300))
await visit.keyboard.press('Escape')
const r1 = await tryOrder({ product_id: PZ.id, quantity: 1, addon_ids: [], notes: null })
ok('servidor recusa pedido online durante a pausa (mensagem clara)', !!r1.error && r1.error.message.includes('pausou os pedidos'), r1.error?.message)
let d = await reorderDialog(901)
ok('"Pedir de novo" na pausa: avisa que a loja pausou', flat(await d.innerText()).includes('A loja pausou os pedidos agora. Os itens ficam no carrinho para quando ela voltar.'), flat(await d.innerText()))
await visit.keyboard.press('Escape')

console.log('# Painel: retomar')
await banner.getByRole('button', { name: 'Retomar agora' }).click()
await panel.getByText('Loja retomada: a vitrine voltou a aceitar pedidos').waitFor({ timeout: 10000 })
await banner.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
ok('aviso some e "Pausar pedidos" volta', !(await banner.count()) && await panel.getByRole('button', { name: 'Pausar pedidos' }).isVisible())
await openStore()
ok('vitrine volta a "Aberto agora"', flat(await visit.locator('header').innerText()).includes('Aberto agora'))
const r2 = await tryOrder({ product_id: PZ.id, quantity: 1, addon_ids: [], notes: null })
ok('pedido online aceito depois de retomar', !r2.error && r2.data?.order_id, r2.error?.message); if (r2.data) placed.push(r2.data.order_id)

console.log('# Painel: "Esgotou" no cardápio e nos combos')
await panel.goto(`${BASE}/app/${SLUG}/cardapio`)
await panel.getByRole('button', { name: 'Marcar Suco QA Pausa como esgotado hoje' }).click()
await panel.getByText('Suco QA Pausa marcado como esgotado hoje (volta sozinho amanhã)').waitFor({ timeout: 10000 })
const sb = panel.getByRole('button', { name: 'Desmarcar esgotado hoje: Suco QA Pausa' })
ok('botão vira "Esgotado hoje" (pressionado)', (await sb.innerText()).includes('Esgotado hoje') && (await sb.getAttribute('aria-pressed')) === 'true')
await panel.screenshot({ path: `${OUT}/03-cardapio-esgotado.png` })
const until = must(await owner.from('products').select('sold_out_until').eq('id', SC.id).single(), 'esgotado').sold_out_until
const local = new Date(until).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })
ok('vale até a meia-noite da loja', local === '00:00' && Date.parse(until) > Date.now() && Date.parse(until) - Date.now() <= 86400000, [until, local])
await panel.goto(`${BASE}/app/${SLUG}/combos`)
await panel.getByRole('button', { name: 'Marcar Combo QA Pausa como esgotado hoje' }).click()
await panel.getByText('Combo QA Pausa marcado como esgotado hoje (volta sozinho amanhã)').waitFor({ timeout: 10000 })
ok('combo marcado no painel', (await panel.getByRole('button', { name: 'Desmarcar esgotado hoje: Combo QA Pausa' }).getAttribute('aria-pressed')) === 'true')

console.log('# Vitrine e "Pedir de novo" com itens esgotados hoje')
await openStore()
const sucoBtn = visit.getByRole('button', { name: /Suco QA Pausa/ }).first()
ok('produto esgotado hoje: selo e toque bloqueado', flat(await visit.locator('main').innerText()).includes('Esgotado hoje') && await sucoBtn.isDisabled())
const comboBtn = visit.getByRole('button', { name: 'Combo Combo QA Pausa: esgotado hoje' })
ok('combo esgotado hoje: selo e toque bloqueado', await comboBtn.isDisabled() && flat(await comboBtn.innerText()).includes('Esgotado hoje'))
await visit.screenshot({ path: `${OUT}/04-vitrine-esgotados.png`, fullPage: true })
const r3 = await tryOrder({ product_id: SC.id, quantity: 1, addon_ids: [], notes: null })
ok('servidor recusa produto esgotado hoje', !!r3.error && r3.error.message.includes('Suco QA Pausa está esgotado hoje'), r3.error?.message)
const r4 = await tryOrder({ combo_id: CB.id, quantity: 1 })
ok('servidor recusa combo esgotado hoje', !!r4.error && r4.error.message.includes('Combo QA Pausa está esgotado hoje'), r4.error?.message)
d = await reorderDialog(901)
let dt = flat(await d.innerText())
ok('"Pedir de novo": suco fica de fora com "está esgotado hoje"; pizza entra', dt.includes('Suco QA Pausa está esgotado hoje') && dt.includes('1x Pizza QA Pausa') && !dt.includes('1x Suco QA Pausa'), dt)
await visit.screenshot({ path: `${OUT}/05-pedir-de-novo-esgotado.png` })
await d.getByRole('button', { name: 'Colocar no carrinho' }).click()
const cart = await visit.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '[]'), `ordena:cart:${SLUG}`)
ok('carrinho recebe só o que está disponível', cart.some((l) => l.product_id === PZ.id) && !cart.some((l) => l.product_id === SC.id), JSON.stringify(cart))
d = await reorderDialog(902)
dt = flat(await d.innerText())
ok('"Pedir de novo": combo esgotado hoje fica de fora com aviso', dt.includes('Combo QA Pausa está esgotado hoje') && dt.includes('1x Pizza QA Pausa'), dt)
await visit.keyboard.press('Escape')

console.log('# Painel: voltou a vender')
await panel.getByRole('button', { name: 'Desmarcar esgotado hoje: Combo QA Pausa' }).click()
await panel.getByText('Combo QA Pausa voltou a ficar disponível na loja').waitFor({ timeout: 10000 })
await panel.goto(`${BASE}/app/${SLUG}/cardapio`)
await panel.getByRole('button', { name: 'Desmarcar esgotado hoje: Suco QA Pausa' }).click()
await panel.getByText('Suco QA Pausa voltou a ficar disponível na loja').waitFor({ timeout: 10000 })
await openStore()
ok('vitrine: itens voltam a vender', !(await visit.getByRole('button', { name: /Suco QA Pausa/ }).first().isDisabled())
  && !(await visit.getByRole('button', { name: 'Combo Combo QA Pausa: esgotado hoje' }).count()))
const r5 = await tryOrder({ product_id: SC.id, quantity: 1, addon_ids: [], notes: null })
ok('pedido com o item de volta aceito', !r5.error && r5.data?.order_id, r5.error?.message); if (r5.data) placed.push(r5.data.order_id)

console.log('# Celular: painel pausado')
const mctx = await browser.newContext({ ...devices['iPhone 13'] })
const m = await mctx.newPage(); watch(m)
await m.goto(`${BASE}/entrar`)
await m.getByLabel('E-mail').fill(qa.email); await m.getByLabel('Senha').fill(qa.password)
await m.getByRole('button', { name: 'Entrar' }).click()
await m.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await m.goto(`${BASE}/app/${SLUG}/pedidos`)
await m.getByRole('button', { name: 'Pausar pedidos' }).click()
await m.getByRole('dialog').getByRole('button', { name: 'Até eu retomar' }).click()
const mb = m.getByRole('status').filter({ hasText: 'Loja pausada' })
await mb.waitFor({ timeout: 10000 })
ok('celular: pausa sem prazo mostra "até você retomar"', flat(await mb.innerText()).includes('Loja pausada até você retomar.'))
ok('celular: sem rolagem lateral', (await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0)
const rb = await mb.getByRole('button', { name: 'Retomar agora' }).boundingBox()
ok('celular: "Retomar agora" com área de toque de 44 px', rb && rb.height >= 43.5, JSON.stringify(rb))
await m.screenshot({ path: `${OUT}/06-celular-pausada.png` })
await openStore()
ok('vitrine sem prazo: aviso sem horário inventado', flat(await visit.locator('header').innerText()).includes('A loja pausou os pedidos por alguns instantes. Você pode ver o cardápio'))
await mb.getByRole('button', { name: 'Retomar agora' }).click()
await mb.waitFor({ state: 'detached', timeout: 10000 })
ok('celular: retomada', must(await owner.from('tenant_settings').select('paused_until').eq('tenant_id', TID).single(), 'pausa').paused_until === null)

// encerra os pedidos de teste (só nesta loja de QA)
for (const id of placed) must(await owner.rpc('update_order_status', { p_order: id, p_status: 'cancelled', p_note: 'limpeza do E2E' }), 'cancelar')
ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
