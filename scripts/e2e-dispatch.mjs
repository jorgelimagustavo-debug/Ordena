// E2E do Despacho de Entregas em Lote (migrações 0036 + 0037) contra um backend real, numa loja de QA isolada:
// talão de entrega com código + QR (retirada sem); capacidade nas Configurações; Central de Despacho com código LOTE-XXXX,
// filtros (bairro, região, status, horário, pagamento), sugestões por bairro/região (sem GPS), entregadores livres/ocupados,
// revisão antes de criar, troca de entregador antes da saída, folha impressa com o LOTE; conferência pelo código e pelo
// link do QR (inclusive passando pelo login) no celular do entregador; saída confirmada pelo entregador e saída despachada
// pela loja; avisos wa.me registrados; saída parcialmente concluída e resolução (voltar para a loja, nova tentativa,
// cancelar); concluídas do dia; isolamento e permissões.
// Uso: QA_OWNER_FILE=dono.json QA_COURIER_FILE=entregador.json [QA_COURIER2_FILE=entregador2.json] [ENV_FILE=.env.local]
//      BASE_URL=http://localhost:4173 node scripts/e2e-dispatch.mjs <slug-qa> <pasta-capturas>
// dono.json / entregador*.json: {email,password} de contas de QA (nunca versionar). ENV_FILE aponta para outro backend
// (ex.: Supabase local); sem ele, usa .env.local. QA_COURIER2_FILE habilita a troca de entregador pela tela.
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const qaC = JSON.parse(fs.readFileSync(process.env.QA_COURIER_FILE, 'utf8'))
const qaC2 = process.env.QA_COURIER2_FILE ? JSON.parse(fs.readFileSync(process.env.QA_COURIER2_FILE, 'utf8')) : null
if (![qa, qaC, ...(qaC2 ? [qaC2] : [])].every((c) => /^qa\..*@ordena\.test$/.test(c.email))) die('contas precisam ser de QA')
const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const cour = client(); const cour2 = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE || mem.base_role !== 'owner') die('a loja precisa ser de teste e a conta, a dona')
const TID = mem.tenant_id
fs.mkdirSync(OUT, { recursive: true })

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }

// Arraste (Camada 3, dnd kit) pela alça "Arrastar …": mouse em passos até o centro do item de destino.
// mouse/teclado crus não esperam o botão ficar ativo como o click(): a tela desativa a lista enquanto grava a ação anterior
const enabled = async (handle) => { await handle.waitFor({ timeout: 15000 }); const end = Date.now() + 15000; while (Date.now() < end && !(await handle.isEnabled())) await new Promise((r) => setTimeout(r, 200)) }
// O mouse cru do Playwright não rola a página como o click(): se a alça está abaixo da borda da janela (depende de onde a
// ação anterior deixou a rolagem), o botão é apertado fora da tela e o arraste nem começa. Por isso: centraliza a alça,
// espera a rede assentar e a posição ficar parada, mede logo antes de apertar e confere no
// anúncio do dnd kit que o arraste começou.
const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
async function settledBox(pg, el) {
  await pg.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined)
  let prev = null
  for (let i = 0; i < 40; i++) {
    const b = await el.boundingBox()
    if (b && prev && Math.abs(b.y - prev.y) < 1 && Math.abs(b.x - prev.x) < 1) return b
    prev = b; await pg.waitForTimeout(100)
  }
  return prev
}
const dndLive = (pg) => pg.evaluate(() => [...document.querySelectorAll('[id^="DndLiveRegion"]')].map((e) => e.textContent).join(' '))
async function dragByMouse(pg, handle, target) {
  await enabled(handle); await target.waitFor({ timeout: 15000 })
  await handle.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }))
  // o alvo é medido uma vez, antes de apertar: durante o arraste o dnd kit desloca os itens para abrir espaço
  const t = center(await settledBox(pg, target)); const h = center(await settledBox(pg, handle))
  await pg.mouse.move(h.x, h.y); await pg.mouse.down()
  await pg.mouse.move(h.x, h.y + Math.sign(t.y - h.y) * 6) // passa dos 4 px de ativação, já na direção do alvo
  const started = await dndLive(pg).then((x) => /vai para|pegou/.test(x))
  for (let i = 1; i <= 12; i++) { await pg.mouse.move(h.x, h.y + (t.y - h.y) * i / 12); await pg.waitForTimeout(16) }
  await pg.waitForTimeout(150); await pg.mouse.up(); await pg.waitForTimeout(300)
  return started
}
// Teclado: Espaço pega, setas movem, Espaço solta (ou Esc cancela).
async function dragByKeys(pg, handle, keys) {
  await enabled(handle); await handle.focus(); await pg.keyboard.press('Space'); await pg.waitForTimeout(150)
  for (const k of keys) { await pg.keyboard.press(k); await pg.waitForTimeout(250) }
}
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[  ]/g, ' ').replace(/\s+/g, ' ')
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 400)) } return v }
// mesmo cálculo do banco e do site (Luhn)
const digit = (n) => { const s = String(n); let sum = 0; for (let i = 0; i < s.length; i++) { let d = +s[s.length - 1 - i]; if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9 } sum += d } return (10 - (sum % 10)) % 10 }
const code = (n) => `${n}-${digit(n)}`
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')

console.log('# Preparação (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 5, payment_methods: ['pix', 'cash'] }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.rpc('set_store_pause', { p_tenant: TID, p_minutes: 0 }), 'sem pausa')
// reexecução na mesma loja de QA: desfaz saídas em montagem e encerra pedidos abertos (nada fora desta loja)
const prev = must(await owner.from('delivery_runs').select('id, status').eq('tenant_id', TID).in('status', ['open', 'dispatched', 'partial']), 'saídas')
if (prev.some((r) => r.status !== 'open')) die('a loja de QA tem saída na rua ou com pendência: use uma loja nova')
for (const r of prev) must(await owner.rpc('cancel_delivery_run', { p_run: r.id }), 'desfazer saída anterior')
for (const o of must(await owner.from('orders').select('id').eq('tenant_id', TID).in('status', ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery']), 'abertos'))
  must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'cancelled', p_note: 'limpeza do E2E' }), 'cancelar anterior')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Saída QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Saída QA' }).select().single(), 'categoria')
if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Marmita QA'), 'produto')).length)
  must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Marmita QA', price: 25, is_active: true }).select(), 'produto')
const roles = must(await owner.from('roles').select('id, base_role').eq('tenant_id', TID), 'papéis')
const add = await owner.rpc('add_member', { p_tenant: TID, p_email: qaC.email, p_role_id: roles.find((x) => x.base_role === 'courier').id, p_display_name: 'Entregador Saída QA' })
if (add.error && !/já/i.test(add.error.message)) die(`equipe: ${add.error.message}`)
if ((await cour.auth.signInWithPassword(qaC)).error) die('login do entregador de QA')
const member = must(await owner.from('tenant_users').select('id').eq('tenant_id', TID).eq('user_id', (await cour.auth.getUser()).data.user.id).single(), 'membro')
const known = must(await owner.from('couriers').select('id, name').eq('tenant_id', TID), 'entregadores')
const idOf = (name) => known.find((c) => c.name === name)?.id ?? null
const C1 = must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: idOf('Entregador Saída QA'), p_name: 'Entregador Saída QA', p_phone: '41966661111', p_vehicle: 'Moto', p_member: member.id, p_active: true }), 'entregador') ?? idOf('Entregador Saída QA')
let C2 = null
if (qaC2) {
  const add2 = await owner.rpc('add_member', { p_tenant: TID, p_email: qaC2.email, p_role_id: roles.find((x) => x.base_role === 'courier').id, p_display_name: 'Entregador Dois QA' })
  if (add2.error && !/já/i.test(add2.error.message)) die(`equipe 2: ${add2.error.message}`)
  if ((await cour2.auth.signInWithPassword(qaC2)).error) die('login do entregador 2 de QA')
  const m2 = must(await owner.from('tenant_users').select('id').eq('tenant_id', TID).eq('user_id', (await cour2.auth.getUser()).data.user.id).single(), 'membro 2')
  C2 = must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: idOf('Entregador Dois QA'), p_name: 'Entregador Dois QA', p_phone: '41966663333', p_vehicle: 'Bike', p_member: m2.id, p_active: true }), 'entregador 2') ?? idOf('Entregador Dois QA')
}
// capacidade padrão no início (reexecução); regiões de entrega para o filtro e a sugestão por região
must(await owner.rpc('set_dispatch_settings', { p_tenant: TID, p_max_stops: 20, p_allow_next_while_out: true }), 'capacidade padrão')
const zoneId = async (name) => (must(await owner.from('delivery_zones').select('id').eq('tenant_id', TID).eq('name', name), 'região'))[0]?.id
  ?? must(await owner.from('delivery_zones').insert({ tenant_id: TID, name, fee: 5, min_order_value: 0, is_active: true }).select('id').single(), 'região').id
const ZN = await zoneId('Zona Norte QA'); const ZS = await zoneId('Zona Sul QA')
must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: idOf('Moto Sem Login QA'), p_name: 'Moto Sem Login QA', p_phone: '41966662222', p_vehicle: 'Moto', p_member: null, p_active: true }), 'entregador sem login')

const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const marmita = sf.products.find((p) => p.name === 'Marmita QA')
const place = async (o) => must(await anon.rpc('place_order', { p_slug: SLUG, p_zone_id: o.p_fulfillment === 'delivery' ? ZN : null, p_coupon_code: null, p_change_for: null, p_notes: null, p_address: null,
  p_items: [{ product_id: marmita.id, quantity: 1, addon_ids: [], notes: null }], ...o }), 'pedido')
const addr = (n, neighborhood = 'Centro') => ({ street: 'Rua da Saída', number: String(n), complement: null, neighborhood, reference: n === 1 ? 'Portão verde' : null })
const D1 = await place({ p_customer_name: 'Ana Saída', p_customer_phone: '(41) 98888-1111', p_fulfillment: 'delivery', p_payment_method: 'cash', p_address: addr(1), p_change_for: 50 })
const D2 = await place({ p_customer_name: 'Bruno Saída', p_customer_phone: '(41) 98888-2222', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(2) })
// "centro" minúsculo e região Sul: a sugestão por bairro ignora caixa/acento; a por região separa
const D3 = await place({ p_customer_name: 'Carla Saída', p_customer_phone: '(41) 98888-3333', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(3, 'centro'), p_zone_id: ZS })
const D4 = await place({ p_customer_name: 'Davi Individual', p_customer_phone: '(41) 98888-4444', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(4) })
const D5 = await place({ p_customer_name: 'Elisa Lote Loja', p_customer_phone: '(41) 98888-6666', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(5, 'Batel') })
const D6 = await place({ p_customer_name: 'Fábio Lote Loja', p_customer_phone: '(41) 98888-7777', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(6, 'Batel') })
const P = await place({ p_customer_name: 'Eva Retirada', p_customer_phone: '(41) 98888-5555', p_fulfillment: 'pickup', p_payment_method: 'pix' })
const byNumber = async (n) => must(await owner.from('orders').select('id, status, total').eq('tenant_id', TID).eq('number', n).single(), 'pedido')
const ids = {}
for (const o of [D1, D2, D3, D4, D5, D6, P]) {
  const r = await byNumber(o.number); ids[o.number] = r.id
  if (r.status === 'pending') must(await owner.rpc('update_order_status', { p_order: r.id, p_status: 'confirmed' }), 'confirmar')
}
for (const o of [D1, D2, D3, P]) must(await owner.rpc('update_order_status', { p_order: ids[o.number], p_status: 'ready' }), 'pronto')
must(await owner.rpc('set_order_payment', { p_order: ids[D3.number], p_status: 'paid', p_method: 'pix' }), 'D3 paga')
ok('7 pedidos: 3 entregas prontas, 3 entregas confirmadas, 1 retirada pronta',
  (await Promise.all([D1, D2, D3, P].map((o) => byNumber(o.number)))).every((o) => o.status === 'ready')
  && (await Promise.all([D4, D5, D6].map((o) => byNumber(o.number)))).every((o) => o.status === 'confirmed'))
const delOf = async (n) => (await owner.from('deliveries').select('id, status, courier_id, run_id, run_position, checked_at').eq('order_id', ids[n]).maybeSingle()).data

const browser = await chromium.launch()
const errors = []
async function open(ctxOpt, cred) {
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
  if (cred) {
    await page.goto(`${BASE}/entrar`)
    await page.getByLabel('E-mail').fill(cred.email); await page.getByLabel('Senha').fill(cred.password)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  }
  return { ctx, page }
}
const toast = async (page, text) => page.getByRole('region', { name: 'Notificações' }).getByText(text).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
const frameText = (page) => page.evaluate(() => (document.getElementById('ordena-print-frame')?.contentDocument?.body?.innerText ?? '').replace(/[\s\u00a0\u202f]+/g, ' '))
const frameHtml = (page) => page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.documentElement?.outerHTML ?? '')

// ---------------- Talão ----------------
console.log('# Talão: código + QR só na entrega')
const { ctx: dctx, page: desk } = await open({ viewport: { width: 1280, height: 860 } }, qa)
const printOrder = async (n) => {
  await desk.goto(`${BASE}/app/${SLUG}/pedidos`)
  await desk.getByRole('button', { name: new RegExp(`#${n}\\b`) }).first().click()
  const dlg = desk.getByRole('dialog')
  await dlg.getByRole('button', { name: /^(Imprimir|Reimprimir)$/ }).click()
  await until(async () => (await frameText(desk)).includes(`#${n}`) ? true : null)
  const html = await frameHtml(desk); const text = await frameText(desk)
  await dlg.getByRole('button', { name: 'Fechar' }).first().click().catch(() => {})
  return { html, text }
}
const t1 = await printOrder(D1.number)
const link1 = `${BASE}/app/${SLUG}/minhas-entregas?conferir=${code(D1.number)}`
ok('talão de entrega: "CÓDIGO DA SAÍDA" com o código e dígito verificador', t1.text.includes('CÓDIGO DA SAÍDA') && t1.text.includes(code(D1.number)), t1.text.slice(-260))
ok('talão de entrega: QR em SVG próprio (sem imagem externa)', /<svg [^>]*viewBox="0 0 \d+ \d+"/.test(t1.html) && !/<img|https?:\/\/(?!www\.w3\.org)[^"]*\.(png|js)/.test(t1.html.split('<svg')[1] ?? ''))
ok('QR com tamanho de bobina 80 mm (26 mm)', t1.html.includes('width:26mm'))
await desk.evaluate((h) => { document.body.innerHTML = h }, (t1.html.match(/<div class="disp">[\s\S]*?<\/svg><\/div>/) ?? [''])[0])
await desk.setViewportSize({ width: 600, height: 400 })
await desk.locator('.qr').first().evaluate((e) => { e.style.width = '300px'; e.style.height = '300px' }).catch(() => {})
await desk.locator('.qr').first().screenshot({ path: `${OUT}/qr-talao-${D1.number}.png` }).catch(() => {})
fs.writeFileSync(`${OUT}/qr-talao-${D1.number}.txt`, link1)
await desk.setViewportSize({ width: 1280, height: 860 })
const tp = await printOrder(P.number)
ok('talão de retirada: sem código nem QR', !tp.text.includes('CÓDIGO DA SAÍDA') && !tp.html.includes('<svg') && tp.text.includes('RETIRADA'))

// ---------------- Configurações: capacidade ----------------
console.log('# Configurações (dono): capacidade das saídas')
await desk.goto(`${BASE}/app/${SLUG}/configuracoes`)
const cap = desk.getByLabel('Máximo de paradas por saída')
await cap.waitFor({ timeout: 20000 })
ok('capacidade padrão: 20 paradas, próxima saída liberada', await cap.inputValue() === '20'
  && await desk.getByLabel('Permitir montar a próxima saída de um entregador enquanto outra está na rua').isChecked())
await cap.fill('51')
ok('capacidade fora de 1 a 50: aviso e botão desativado', await desk.getByText('Informe um número inteiro de 1 a 50.').isVisible()
  && await desk.getByRole('button', { name: 'Salvar capacidade' }).isDisabled())
await cap.fill('2')
await desk.getByRole('button', { name: 'Salvar capacidade' }).click()
ok('salvar capacidade 2: aviso e servidor', await toast(desk, 'Capacidade das saídas salva')
  && must(await owner.rpc('get_dispatch_settings', { p_tenant: TID }), 'capacidade').max_stops === 2)
ok('servidor recusa capacidade 51 (22023)', (await owner.rpc('set_dispatch_settings', { p_tenant: TID, p_max_stops: 51, p_allow_next_while_out: true })).error?.code === '22023')
ok('entregador não altera a capacidade (42501)', (await cour.rpc('set_dispatch_settings', { p_tenant: TID, p_max_stops: 50, p_allow_next_while_out: true })).error?.code === '42501')

// ---------------- Central de Despacho ----------------
console.log('# Central de Despacho (dono): filtros, sugestões, revisão e montagem')
await desk.goto(`${BASE}/app/${SLUG}`)
await desk.getByRole('link', { name: 'Central de Despacho' }).first().click()
await desk.getByRole('heading', { name: 'Central de Despacho', level: 1 }).waitFor({ timeout: 20000 })
ok('menu: "Central de Despacho" abre a página própria', desk.url().endsWith(`/app/${SLUG}/despacho`), desk.url())
const readyList = desk.getByRole('list', { name: 'Pedidos prontos para sair' })
await readyList.waitFor({ timeout: 20000 })
// as regiões chegam numa consulta própria, depois da lista: espera o nome aparecer em vez de ler na hora
const rt = (await until(async () => { const t = flat(await readyList.innerText()); return t.includes('região Zona Norte QA') ? t : null })) ?? flat(await readyList.innerText())
const shownNumbers = async () => (await readyList.getByRole('listitem').allInnerTexts().catch(() => [])).map((x) => Number((x.match(/#(\d+)/) ?? [])[1]))
const first = (await shownNumbers()).sort((a, b) => a - b)
ok('"Prontos para sair": só entregas no estado Pronto (sem as confirmadas nem a retirada)',
  JSON.stringify(first) === JSON.stringify([D1, D2, D3].map((o) => o.number).sort((a, b) => a - b)), JSON.stringify(first))
ok('cada pronto mostra o código do talão, pagamento, horário e região', rt.includes(code(D2.number)) && rt.includes('Dinheiro') && /há \d+ min/.test(rt) && rt.includes('região Zona Norte QA'), rt)
const filters = desk.getByRole('group', { name: 'Filtros dos pedidos' })
await desk.getByRole('group', { name: 'Status do pedido' }).getByRole('button', { name: /^Em preparo/ }).click()
ok('status "Em preparo": mostra as confirmadas, sem caixa de seleção', JSON.stringify((await until(async () => { const n = await shownNumbers(); return n.length === 3 ? n : null })).sort()) === JSON.stringify([D4, D5, D6].map((o) => o.number).sort())
  && await readyList.getByRole('checkbox').count() === 0)
await desk.getByRole('group', { name: 'Status do pedido' }).getByRole('button', { name: /^Prontos/ }).click()
await filters.getByLabel('Pagamento').selectOption({ label: 'Já pago' })
ok('pagamento "Já pago": só o pedido pago', JSON.stringify(await until(async () => { const n = await shownNumbers(); return n.length === 1 ? n : null })) === JSON.stringify([D3.number]))
await filters.getByLabel('Pagamento').selectOption({ label: 'Dinheiro' })
ok('pagamento "Dinheiro": só o pedido em dinheiro', JSON.stringify(await until(async () => { const n = await shownNumbers(); return n.length === 1 && n[0] === D1.number ? n : null })) === JSON.stringify([D1.number]))
await filters.getByLabel('Pagamento').selectOption({ label: 'Todos' })
await filters.getByLabel('Região').selectOption({ label: 'Zona Sul QA' })
ok('região "Zona Sul QA": só o pedido da região', JSON.stringify(await until(async () => { const n = await shownNumbers(); return n.length === 1 ? n : null })) === JSON.stringify([D3.number]))
await filters.getByLabel('Região').selectOption({ label: 'Todas as regiões' })
const bairroOpts = await filters.getByLabel('Bairro').locator('option').allInnerTexts()
ok('bairros sem repetir por caixa/acento ("Centro" e "centro" viram um)', bairroOpts.filter((x) => /centro/i.test(x)).length === 1 && bairroOpts.includes('Batel'), bairroOpts.join('|'))
await filters.getByLabel('Bairro').selectOption({ label: 'Batel' })
ok('bairro "Batel" (só confirmados): "Nenhum pedido com estes filtros"', await desk.getByText('Nenhum pedido com estes filtros').isVisible())
await filters.getByLabel('Bairro').selectOption({ index: 0 })
await filters.getByLabel('Horário do pedido').selectOption({ label: 'Mais de 30 min' })
ok('horário "Mais de 30 min": nenhum (pedidos recém-feitos)', await desk.getByText('Nenhum pedido com estes filtros').isVisible())
await filters.getByLabel('Horário do pedido').selectOption({ label: 'Até 15 min' })
ok('horário "Até 15 min": os 3 prontos', (await until(async () => { const n = await shownNumbers(); return n.length === 3 ? n : null }))?.length === 3)
await desk.getByRole('button', { name: 'Limpar filtros' }).first().click()
const sug = desk.getByLabel('Sugestões de agrupamento')
const sugText = flat(await sug.innerText())
ok('sugestões por bairro e região, sem distância nem GPS', sugText.includes('Bairro Centro · 3') && sugText.includes('Região Zona Norte QA · 2') && sugText.includes('Não usa distância nem GPS'), sugText)
await sug.getByRole('button', { name: 'Selecionar 3 pedidos do bairro Centro' }).click()
ok('capacidade 2: a sugestão seleciona só 2 e avisa', await toast(desk, 'Uma saída tem no máximo 2 paradas') && await readyList.getByRole('checkbox', { checked: true }).count() === 2)
ok('servidor recusa saída acima da capacidade', (await owner.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [D1, D2, D3].map((o) => ids[o.number]) })).error?.message?.includes('no máximo 2 paradas'))
must(await owner.rpc('set_dispatch_settings', { p_tenant: TID, p_max_stops: 20, p_allow_next_while_out: true }), 'capacidade 20')
await desk.reload()
await readyList.waitFor({ timeout: 20000 })
const couriersBox = desk.getByRole('list', { name: 'Situação dos entregadores' })
await couriersBox.waitFor({ timeout: 20000 })
ok('entregadores: livre e "sem login · só avulsas"', (await couriersBox.getByRole('listitem', { name: 'Entregador Saída QA: Livre' }).count()) === 1
  && flat(await couriersBox.innerText()).includes('sem login · só avulsas'))
await desk.getByLabel('Sugestões de agrupamento').getByRole('button', { name: 'Selecionar 3 pedidos do bairro Centro' }).click()
await desk.getByRole('button', { name: 'Revisar saída (3)' }).click()
const rev = desk.getByRole('dialog', { name: 'Revisar saída' })
await rev.waitFor({ timeout: 10000 })
const revSel = rev.getByLabel('Entregador da saída')
await revSel.locator('option', { hasText: 'Entregador Saída QA' }).waitFor({ state: 'attached', timeout: 20000 }).catch(() => {})
const opts = await revSel.locator('option').allInnerTexts()
ok('revisão: só entregador com login, com a situação ("Livre")', opts.includes('Entregador Saída QA · Livre') && !opts.some((x) => x.includes('Moto Sem Login QA')), opts.join('|'))
ok('revisão: "Criar saída" desativado sem entregador', await rev.getByRole('button', { name: 'Criar saída' }).isDisabled())
await rev.getByRole('button', { name: `Descer o pedido #${D1.number}` }).click()
const revOrder = (await rev.getByRole('list', { name: 'Ordem das paradas' }).getByRole('listitem').allInnerTexts()).map((x) => Number((x.match(/#(\d+)/) ?? [])[1]))
ok('revisão: reordenar antes de criar (2, 1, 3)', JSON.stringify(revOrder) === JSON.stringify([D2, D1, D3].map((o) => o.number)), JSON.stringify(revOrder))
{ // arraste na revisão (dentro do modal): teclado com Esc, teclado até o fim, mouse de volta
  const revList = rev.getByRole('list', { name: 'Ordem das paradas' })
  const nums = async () => (await revList.getByRole('listitem').allInnerTexts()).map((x) => Number((x.match(/#(\d+)/) ?? [])[1]))
  const h3 = rev.getByRole('button', { name: `Arrastar o pedido #${D3.number} para mudar a ordem` })
  ok('revisão: alça de arraste com nome e papel ("item arrastável")', await h3.getAttribute('aria-roledescription') === 'item arrastável')
  await dragByKeys(desk, h3, ['ArrowUp', 'Escape'])
  ok('revisão: Esc durante o arraste cancela só o arraste (modal aberto, ordem igual)', await rev.isVisible() && JSON.stringify(await nums()) === JSON.stringify([D2, D1, D3].map((o) => o.number)), JSON.stringify(await nums()))
  await dragByKeys(desk, h3, ['ArrowUp', 'Space'])
  ok('revisão: arrastar pelo teclado (2, 3, 1)', JSON.stringify(await nums()) === JSON.stringify([D2, D3, D1].map((o) => o.number)), JSON.stringify(await nums()))
  ok('revisão: anúncio em português para leitor de tela', flat(await rev.innerText()).includes(`pedido #${D3.number} ficou na posição 2 de 3`))
  const began = await dragByMouse(desk, h3, revList.getByRole('listitem').nth(2))
  ok('revisão: arrastar com o mouse de volta (2, 1, 3)', JSON.stringify(await nums()) === JSON.stringify([D2, D1, D3].map((o) => o.number)), JSON.stringify({ ordem: await nums(), arrasteComecou: began }))
}
ok('revisão: totais com a cobrar e troco', flat(await rev.innerText()).includes('3 paradas') && flat(await rev.innerText()).includes('troco a levar'))
await revSel.selectOption({ label: 'Entregador Saída QA · Livre' })
await rev.getByRole('button', { name: 'Criar saída' }).click()
ok('criar saída: aviso de sucesso', await toast(desk, 'Saída montada para Entregador Saída QA: 3 pedidos'))
const run = must(await owner.from('delivery_runs').select('id, code, status, courier_id').eq('tenant_id', TID).eq('status', 'open').single(), 'saída')
ok('servidor: código público LOTE-XXXX', /^LOTE-\d{4,}$/.test(run.code), run.code)
const runBox = desk.getByRole('region', { name: `${run.code} de Entregador Saída QA` })
await runBox.waitFor({ timeout: 15000 })
const pos = async () => (await Promise.all([D1, D2, D3].map((o) => delOf(o.number)))).map((d) => d?.run_id === run.id ? d.run_position : null)
ok('servidor: saída em montagem do entregador com as 3 paradas na ordem revisada', run.courier_id === C1 && JSON.stringify(await pos()) === '[2,1,3]', JSON.stringify(await pos()))
ok('quadro: LOTE, "0 de 3 conferidos" e "Em montagem"', flat(await runBox.innerText()).includes(run.code) && flat(await runBox.innerText()).includes('0 de 3 conferidos') && flat(await runBox.innerText()).includes('Em montagem'))
ok('"Despachar pela loja" desativado antes da conferência completa', await runBox.getByRole('button', { name: 'Despachar pela loja' }).isDisabled())
ok('servidor: loja não despacha sem conferência completa', (await owner.rpc('store_dispatch_run', { p_run: run.id })).error?.message?.includes('Confira todos os pacotes'))
ok('entregadores: "Montando LOTE"', await until(async () => (await couriersBox.getByRole('listitem', { name: `Entregador Saída QA: Montando ${run.code}` }).count()) === 1 ? true : null) === true)
await runBox.getByRole('button', { name: `Subir o pedido #${D1.number}` }).click()
ok('subir no quadro: nova ordem no servidor (1, 2, 3)', JSON.stringify(await until(async () => { const p = await pos(); return p[0] === 1 ? p : null })) === '[1,2,3]')
await runBox.getByRole('button', { name: `Descer o pedido #${D1.number}` }).click()
ok('descer de volta: (2, 1, 3)', JSON.stringify(await until(async () => { const p = await pos(); return p[0] === 2 ? p : null })) === '[2,1,3]')
{ // arraste no quadro: mouse leva o #1 ao topo, teclado devolve; o servidor grava a lista inteira
  const h1 = runBox.getByRole('button', { name: `Arrastar o pedido #${D1.number} para mudar a ordem` })
  const began = await dragByMouse(desk, h1, runBox.getByRole('listitem', { name: `Parada 1: pedido #${D2.number}` }))
  const order = await until(async () => { const p = await pos(); return p[0] === 1 ? p : null })
  ok('arrastar no quadro com o mouse: nova ordem no servidor (1, 2, 3)', JSON.stringify(order) === '[1,2,3]', JSON.stringify({ servidor: await pos(), arrasteComecou: began }))
  await runBox.getByRole('listitem', { name: `Parada 1: pedido #${D1.number}` }).waitFor({ timeout: 15000 })
  await dragByKeys(desk, h1, ['ArrowDown', 'Space'])
  ok('arrastar no quadro pelo teclado: de volta (2, 1, 3)', JSON.stringify(await until(async () => { const p = await pos(); return p[0] === 2 ? p : null })) === '[2,1,3]')
  await runBox.getByRole('listitem', { name: `Parada 1: pedido #${D2.number}` }).waitFor({ timeout: 15000 })
}
await runBox.getByRole('button', { name: `Tirar o pedido #${D3.number} da saída` }).click()
ok('tirar da saída: o pedido volta para "Prontos para sair"', await toast(desk, `Pedido #${D3.number} voltou para Prontos para sair`) && (await until(async () => (await delOf(D3.number)) === null ? true : null)) === true)
await readyList.getByLabel(`#${D3.number}`).check()
await desk.getByRole('button', { name: 'Revisar saída (1)' }).click()
await rev.waitFor({ timeout: 10000 })
await revSel.selectOption({ label: `Entregador Saída QA · Montando ${run.code}` })
ok('revisão: entregador com saída em montagem: os pedidos entram no fim dela', flat(await rev.innerText()).includes(`já tem a ${run.code} em montagem`))
await rev.getByRole('button', { name: `Adicionar à ${run.code}` }).click()
ok('adicionar à saída existente: volta como 3ª parada', await toast(desk, `1 pedido adicionado à ${run.code} de Entregador Saída QA`) && JSON.stringify(await until(async () => { const p = await pos(); return p[2] === 3 ? p : null })) === '[2,1,3]')
if (C2) {
  await runBox.getByRole('button', { name: 'Trocar entregador' }).click()
  const sw = desk.getByRole('dialog', { name: `Trocar entregador da ${run.code}` })
  await sw.getByLabel('Novo entregador').selectOption({ label: 'Entregador Dois QA · Livre' })
  ok('troca: avisa que a conferência recomeça', flat(await sw.innerText()).includes('A conferência recomeça'))
  await sw.getByRole('button', { name: 'Trocar entregador' }).click()
  ok('troca de entregador antes da saída: aviso e servidor', await toast(desk, `${run.code} agora é de Entregador Dois QA`)
    && must(await owner.from('delivery_runs').select('courier_id').eq('id', run.id).single(), 'saída').courier_id === C2
    && (await Promise.all([D1, D2, D3].map((o) => delOf(o.number)))).every((d) => d.courier_id === C2 && d.run_id === run.id))
  const box2 = desk.getByRole('region', { name: `${run.code} de Entregador Dois QA` })
  await box2.waitFor({ timeout: 15000 })
  await box2.getByRole('button', { name: 'Trocar entregador' }).click()
  await sw.getByLabel('Novo entregador').selectOption({ label: `Entregador Saída QA · Livre` })
  await sw.getByRole('button', { name: 'Trocar entregador' }).click()
  ok('troca de volta: saída de novo com o 1º entregador', await toast(desk, `${run.code} agora é de Entregador Saída QA`)
    && must(await owner.from('delivery_runs').select('courier_id').eq('id', run.id).single(), 'saída').courier_id === C1)
  ok('histórico: 2 trocas de entregador registradas', (must(await owner.from('delivery_run_events').select('id').eq('run_id', run.id).eq('event_type', 'courier_changed'), 'eventos')).length === 2)
  await runBox.waitFor({ timeout: 15000 })
} else console.log('  · troca de entregador pela tela: sem QA_COURIER2_FILE (coberta pelos testes de banco)')
const printsBefore = (await desk.evaluate(() => window.__prints.length))
await runBox.getByRole('button', { name: 'Imprimir folha' }).click()
// a folha busca a saída no servidor antes de imprimir: espera a impressão de fato (latência real de produção)
await until(async () => ((await desk.evaluate(() => window.__prints.length)) > printsBefore && (await frameText(desk)).includes(run.code)) ? true : null)
const sheet = await frameText(desk)
const sheetHtml = await frameHtml(desk)
const lastPrint = (await desk.evaluate(() => window.__prints)).at(-1)
ok('folha da saída enviada à impressão (bobina da loja)', lastPrint?.kind === 'run' && lastPrint?.paper === '80mm', JSON.stringify(lastPrint))
ok('folha: código LOTE no topo e no título', sheet.includes(run.code) && sheet.indexOf('SAÍDA DE ENTREGAS') < sheet.indexOf(run.code) && sheetHtml.includes(`<title>Saída ${run.code} - Entregador Saída QA</title>`), sheet.slice(0, 200))
ok('folha: paradas na ordem da loja com código e o que cobrar',
  sheet.includes('SAÍDA DE ENTREGAS') && sheet.indexOf(`1. #${D2.number}`) >= 0 && sheet.indexOf(`1. #${D2.number}`) < sheet.indexOf(`2. #${D1.number}`)
  && sheet.indexOf(`2. #${D1.number}`) < sheet.indexOf(`3. #${D3.number}`) && sheet.includes(code(D1.number)) && sheet.includes('Já pago: não cobrar') && sheet.includes(`levar ${brl(50 - Number((await byNumber(D1.number)).total))}`), sheet)
ok('folha: sem GPS', sheet.includes('sem GPS'))
await desk.screenshot({ path: `${OUT}/01-central-saida-montada.png`, fullPage: true })
await desk.goto(`${BASE}/app/${SLUG}/entregas`)
await desk.getByRole('heading', { name: 'Entregas', level: 1 }).waitFor({ timeout: 20000 })
// os dados chegam depois do título (latência real): espera o conteúdo em vez de ler na hora
const lotText = async () => flat(await desk.getByRole('heading', { name: 'Saídas em lote' }).locator('xpath=ancestor::section[1]').innerText())
const lotCard = (await until(async () => { const t = await lotText(); return t.includes('1 em montagem') ? t : null })) ?? await lotText()
ok('Entregas: resumo das saídas com acesso à Central', lotCard.includes('1 em montagem') && await desk.getByRole('link', { name: 'Abrir a Central de Despacho' }).isVisible(), lotCard)
const indivText = async () => flat(await desk.getByRole('heading', { name: 'Pedidos para entrega' }).locator('xpath=ancestor::section[1]').innerText().catch(() => desk.locator('main').innerText()))
const indiv = (await until(async () => { const t = await indivText(); return t.includes(`${run.code} · parada`) && t.includes(`#${D4.number}`) ? t : null })) ?? await indivText()
ok('lista individual de sempre continua, com o selo "LOTE · parada"', indiv.includes(`${run.code} · parada`) && indiv.includes(`#${D4.number}`), indiv.slice(0, 300))
await desk.getByRole('link', { name: 'Abrir a Central de Despacho' }).click()
await runBox.waitFor({ timeout: 20000 })

// ---------------- Entregador: conferência ----------------
console.log('# Entregador (iPhone): conferir pelo código e pelo QR, confirmar a saída')
const { ctx: pctx, page: phone } = await open(devices['iPhone 13'], qaC)
await phone.goto(`${BASE}/app/${SLUG}/minhas-entregas`)
const box = phone.getByRole('region', { name: 'Saída para conferir' })
await box.waitFor({ timeout: 20000 })
const confirmBtn = box.getByRole('button', { name: /Faltam|Confirmar saída/ })
ok('saída para conferir: 3 paradas na ordem da loja, "0 de 3"', flat(await box.innerText()).includes('0 de 3 conferidos')
  && (await box.getByRole('listitem').allInnerTexts()).map((t) => flat(t)).join('|').match(new RegExp(`1\\. #${D2.number}.*2\\. #${D1.number}.*3\\. #${D3.number}`)) !== null)
ok('confirmar desativado até conferir tudo ("Faltam 3")', await confirmBtn.isDisabled() && (await confirmBtn.innerText()).includes('Faltam 3'))
ok('paradas da saída em montagem não têm "Peguei o pedido" avulso', await phone.getByRole('button', { name: 'Peguei o pedido' }).count() === 0)
const input = box.getByLabel('Código do talão')
await input.fill(`${D2.number}-${(digit(D2.number) + 1) % 10}`); await box.getByRole('button', { name: 'Conferir', exact: true }).click()
ok('dígito errado: "Código inválido"', await toast(phone, 'Código inválido: confira os números do talão'))
must(await owner.rpc('assign_delivery', { p_order: ids[D4.number], p_courier: C1 }), 'D4 individual')
await input.fill(code(D4.number)); await box.getByRole('button', { name: 'Conferir', exact: true }).click()
ok('pacote fora da saída: "Este pacote não está na sua saída"', await toast(phone, 'Este pacote não está na sua saída'))
await input.fill(` #${D2.number} - ${digit(D2.number)} `); await box.getByRole('button', { name: 'Conferir', exact: true }).click()
ok('código digitado (com # e espaços): pacote conferido, "1 de 3"', await toast(phone, `Pacote #${D2.number} conferido (parada 1) · 1 de 3`))
ok('servidor: conferência gravada', !!(await delOf(D2.number)).checked_at)
await phone.goto(link1)
ok('link do QR: confere na hora ("2 de 3")', await toast(phone, `Pacote #${D1.number} conferido (parada 2) · 2 de 3`))
ok('link do QR: o código sai do endereço', await until(async () => !phone.url().includes('conferir=')) === true, phone.url())
// QR lido com o celular deslogado: passa pelo login e volta para a conferência
const { ctx: qctx, page: fresh } = await open(devices['iPhone 13'])
await fresh.goto(`${BASE}/app/${SLUG}/minhas-entregas?conferir=${code(D3.number)}`)
await fresh.waitForURL(/\/entrar/, { timeout: 20000 })
ok('QR deslogado: vai para o login guardando o código', decodeURIComponent(fresh.url()).includes(`conferir=${code(D3.number)}`), fresh.url())
await fresh.getByLabel('E-mail').fill(qaC.email); await fresh.getByLabel('Senha').fill(qaC.password)
await fresh.getByRole('button', { name: 'Entrar' }).click()
ok('depois do login: pacote conferido ("3 de 3")', await toast(fresh, `Pacote #${D3.number} conferido (parada 3) · 3 de 3`))
await qctx.close()
await phone.reload()
await box.waitFor({ timeout: 20000 })
await until(async () => flat(await box.innerText()).includes('3 de 3 conferidos'))
const sizes = await box.locator('a,button,input').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
ok('celular: comandos da conferência com alvo de toque ≥ 44 px', sizes.every((h) => h >= 44), sizes.join(','))
ok('sem rolagem lateral', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await phone.screenshot({ path: `${OUT}/02-entregador-conferido.png`, fullPage: true })
ok('loja: quadro mostra "3 de 3 conferidos" em tempo real', await until(async () => flat(await runBox.innerText()).includes('3 de 3 conferidos'), 20000) === true)
ok('loja: "Aguardando despacho" e "Despachar pela loja" liberado', flat(await runBox.innerText()).includes('Aguardando despacho') && await runBox.getByRole('button', { name: 'Despachar pela loja' }).isEnabled())
ok('dono não confirma a saída do entregador (servidor)', (await owner.rpc('dispatch_delivery_run', { p_run: run.id })).error?.code === 'P0002')
await box.getByRole('button', { name: 'Confirmar saída · 3 pacotes' }).click()
ok('confirmar saída: aviso "Boa rota!"', await toast(phone, 'Saída confirmada: 3 paradas. Boa rota!'))
const r2 = must(await owner.from('delivery_runs').select('status, dispatched_at').eq('id', run.id).single(), 'saída')
const sts = await Promise.all([D1, D2, D3].map((o) => byNumber(o.number)))
ok('servidor: saída na rua, pedidos "saiu para entrega", entregas em rota', r2.status === 'dispatched' && !!r2.dispatched_at && sts.every((o) => o.status === 'out_for_delivery')
  && (await Promise.all([D1, D2, D3].map((o) => delOf(o.number)))).every((d) => d.status === 'picked_up'))
ok('servidor: entrega individual de fora da saída não foi tocada', (await delOf(D4.number)).status === 'assigned' && (await byNumber(D4.number)).status === 'confirmed')

// ---------------- Loja: avisos wa.me ----------------
console.log('# Entregas (dono): avisos pelo WhatsApp depois da saída')
await until(async () => flat(await runBox.innerText()).includes('Despachada'), 20000)
ok('Central: saída "Despachada" pelo entregador, entregador "Na rua"', flat(await runBox.innerText()).includes('despachada pelo entregador')
  && (await couriersBox.getByRole('listitem', { name: `Entregador Saída QA: Na rua · ${run.code}` }).count()) === 1)
ok('servidor: despacho registrado (canal entregador, responsável)', await (async () => { const r = must(await owner.from('delivery_runs').select('dispatch_channel, dispatched_by').eq('id', run.id).single(), 'saída')
  return r.dispatch_channel === 'courier' && r.dispatched_by === (await cour.auth.getUser()).data.user.id })())
const wa1 = await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D2.number} pelo WhatsApp` }).getAttribute('href')
const wa2 = await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D1.number} pelo WhatsApp` }).getAttribute('href')
const msg = (h) => decodeURIComponent((h ?? '').split('?text=')[1] ?? '')
ok('wa.me para o número do cliente com DDI', wa1?.startsWith('https://wa.me/5541988882222?text=') && wa2?.startsWith('https://wa.me/5541988881111?text='), `${wa1} ${wa2}`)
ok('mensagem com a posição na rota (1ª = próxima parada)', msg(wa1).includes(`*Pedido #${D2.number}*`) && msg(wa1).includes('Você é a próxima parada do entregador.'), msg(wa1))
ok('2ª parada: "Você é a 2ª parada de 3 da rota", sem horário previsto', msg(wa2).includes('Você é a 2ª parada de 3 da rota.') && !/minuto|km|GPS/i.test(msg(wa2)), msg(wa2))
ok('nenhuma mensagem enviada automaticamente: só links', await runBox.getByRole('link', { name: /Avisar o cliente/ }).count() === 3)
// abrir o aviso registra no histórico (sem enviar nada); o clique não navega no teste
await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D2.number} pelo WhatsApp` }).evaluate((a) => { a.addEventListener('click', (e) => e.preventDefault(), { once: true }); a.click() })
ok('aviso aberto: registrado e marcado "Avisado (1×)"', await until(async () => (await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D2.number} pelo WhatsApp` }).innerText()).includes('Avisado (1×)') ? true : null) === true
  && (must(await owner.from('delivery_run_events').select('id').eq('run_id', run.id).eq('event_type', 'notice_opened'), 'avisos')).length === 1)
await desk.screenshot({ path: `${OUT}/03-entregas-saida-na-rua.png`, fullPage: true })

// ---------------- Entregador: paradas ----------------
console.log('# Entregador (iPhone): paradas na ordem da loja e saída parcialmente concluída')
await phone.reload()
const ent = (n) => phone.getByRole('listitem', { name: `Entrega do pedido #${n}` })
await ent(D2.number).waitFor({ timeout: 20000 })
const order = await phone.getByRole('listitem', { name: /^Entrega do pedido #/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
ok('cards na ordem da saída, a individual por último', JSON.stringify(order) === JSON.stringify([D2, D1, D3, D4].map((o) => `Entrega do pedido #${o.number}`)), JSON.stringify(order))
ok('selo "Parada 1 de 3" na primeira', flat(await ent(D2.number).innerText()).includes('Parada 1 de 3'))
ok('sem botão de GPS: Google Maps só pelo endereço digitado', (await ent(D2.number).getByRole('link', { name: 'Abrir a parada 1 no Google Maps' }).getAttribute('href')).includes('query=Rua%20da%20Sa%C3%ADda%2C%202'))
await ent(D2.number).getByRole('button', { name: 'Entregue', exact: true }).click()
await ent(D2.number).waitFor({ state: 'detached', timeout: 15000 })
await ent(D1.number).getByRole('button', { name: 'Não entregue' }).click()
const occDlg = phone.getByRole('dialog', { name: `Não entregue: pedido #${D1.number}` })
await occDlg.getByRole('radio', { name: /Cliente ausente/ }).click()
await occDlg.getByRole('button', { name: 'Registrar ocorrência' }).click()
await ent(D1.number).waitFor({ state: 'detached', timeout: 15000 })
ok('saída segue na rua enquanto houver parada em rota', must(await owner.from('delivery_runs').select('status').eq('id', run.id).single(), 'saída').status === 'dispatched')
await ent(D3.number).getByRole('button', { name: 'Entregue', exact: true }).click()
await ent(D3.number).waitFor({ state: 'detached', timeout: 15000 })
const partial = await until(async () => { const r = must(await owner.from('delivery_runs').select('status, closed_at').eq('id', run.id).single(), 'saída'); return r.status === 'partial' ? r : null })
ok('última parada com "não entregue" pendente: saída parcialmente concluída (sem encerrar)', partial?.status === 'partial' && !partial.closed_at)
ok('pedidos: 2 entregues e 1 não entregue (pedido segue com a loja)', (await byNumber(D2.number)).status === 'delivered' && (await byNumber(D3.number)).status === 'delivered'
  && (await delOf(D1.number)).status === 'failed'
  && must(await owner.from('deliveries').select('occurrence').eq('order_id', ids[D1.number]).single(), 'ocorrência').occurrence === 'customer_absent')
ok('individual de fora da saída continua com "Peguei o pedido"', await ent(D4.number).getByRole('button', { name: 'Peguei o pedido' }).isVisible())
ok('sem rolagem lateral', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await phone.screenshot({ path: `${OUT}/04-entregador-paradas.png`, fullPage: true })
await ent(D4.number).getByRole('button', { name: 'Peguei o pedido' }).click()
ok('fluxo individual de sempre: "Peguei o pedido" sem saída', await until(async () => (await byNumber(D4.number)).status === 'out_for_delivery' ? true : null) === true
  || (await delOf(D4.number)).status === 'picked_up')

// ---------------- Central: pendência e "voltar para a loja" ----------------
console.log('# Central de Despacho (dono): pendência, voltar para a loja e concluídas')
ok('Central: "Parcialmente concluída" com 1 pendência', await until(async () => { const t = flat(await runBox.innerText()); return t.includes('Parcialmente concluída') && t.includes('1 pendência') ? true : null }, 20000) === true)
const resolve1 = runBox.getByRole('group', { name: `Resolver o pedido #${D1.number}` })
ok('resolução: nova tentativa, voltar para a loja e cancelar', await resolve1.getByRole('button', { name: 'Nova tentativa' }).isVisible()
  && await resolve1.getByRole('button', { name: 'Voltar para a loja' }).isVisible() && await resolve1.getByRole('button', { name: 'Cancelar pedido' }).isVisible())
ok('entregadores: pendência aparece no entregador', await until(async () => flat(await couriersBox.innerText()).includes('1 pendência') ? true : null) === true)
await desk.screenshot({ path: `${OUT}/05-central-pendencia.png`, fullPage: true })
await resolve1.getByRole('button', { name: 'Voltar para a loja' }).click()
await desk.getByRole('alertdialog').getByRole('button', { name: 'Confirmar retorno' }).click()
ok('voltar para a loja: aviso', await toast(desk, `Pedido #${D1.number} voltou para Prontos para sair`))
const back = await until(async () => { const r = must(await owner.from('delivery_runs').select('status, closed_at').eq('id', run.id).single(), 'saída'); return r.status === 'closed' ? r : null })
ok('servidor: pedido de volta a "Pronto", sem entrega, e a saída concluída', back?.status === 'closed' && (await byNumber(D1.number)).status === 'ready' && (await delOf(D1.number)) === null)
ok('histórico: "stop_returned" com a ocorrência anterior registrada', (must(await owner.from('delivery_run_events').select('event_type').eq('run_id', run.id).eq('event_type', 'stop_returned'), 'eventos')).length === 1)
const done = desk.getByRole('heading', { name: 'Concluídas hoje' }).locator('xpath=ancestor::section[1]')
ok('Central: saída em "Concluídas hoje" com despacho do entregador', await until(async () => { const t = flat(await done.innerText()); return t.includes(run.code) && t.includes('Entregador') ? true : null }, 20000) === true)
ok('Central: o pedido voltou para "Prontos para sair"', await until(async () => (await shownNumbers()).includes(D1.number) ? true : null, 20000) === true)

// ---------------- Central: despacho pela loja, nova tentativa e cancelamento ----------------
console.log('# Central de Despacho (dono): saída despachada pela loja, nova tentativa e cancelamento')
for (const o of [D5, D6]) must(await owner.rpc('update_order_status', { p_order: ids[o.number], p_status: 'ready' }), 'pronto')
await until(async () => (await shownNumbers()).length === 3 ? true : null, 20000)
const sug2 = desk.getByLabel('Sugestões de agrupamento')
await sug2.getByRole('button', { name: 'Selecionar 2 pedidos do bairro Batel' }).click()
await readyList.getByLabel(`#${D1.number}`).check()
await desk.getByRole('button', { name: 'Revisar saída (3)' }).click()
await rev.waitFor({ timeout: 10000 })
const c1opt = await revSel.locator('option', { hasText: 'Entregador Saída QA' }).getAttribute('value')
await revSel.selectOption(c1opt)
await rev.getByRole('button', { name: 'Criar saída' }).click()
ok('segunda saída criada (o 1º entregador está em entrega avulsa, sem saída na rua)', await toast(desk, 'Saída montada para Entregador Saída QA: 3 pedidos'))
const run2 = must(await owner.from('delivery_runs').select('id, code, seq').eq('tenant_id', TID).eq('status', 'open').single(), 'saída 2')
const prevSeq = must(await owner.from('delivery_runs').select('seq').eq('id', run.id).single(), 'seq').seq
ok('código público sequencial por loja', run2.seq === prevSeq + 1 && run2.code === `LOTE-${String(run2.seq).padStart(4, '0')}`, `${run.code} → ${run2.code}`)
const box2 = desk.getByRole('region', { name: `${run2.code} de Entregador Saída QA` })
await box2.waitFor({ timeout: 15000 })
for (const o of [D1, D5, D6]) must(await cour.rpc('courier_check_code', { p_tenant: TID, p_code: code(o.number) }), 'conferir')
ok('Central: conferência completa libera o despacho pela loja', await until(async () => (await box2.getByRole('button', { name: 'Despachar pela loja' }).isEnabled()) ? true : null, 20000) === true)
await box2.getByRole('button', { name: 'Despachar pela loja' }).click()
const dlg = desk.getByRole('alertdialog')
ok('confirmação mostra entregador, paradas e o que cobrar', /Entregador Saída QA sai com 3 paradas, todas conferidas\. A cobrar/.test(flat(await dlg.innerText())), flat(await dlg.innerText()))
await dlg.getByRole('button', { name: 'Despachar agora' }).click()
ok('despachar pela loja: aviso', await toast(desk, `${run2.code} despachada pela loja`))
const r2d = must(await owner.from('delivery_runs').select('status, dispatch_channel, dispatched_by').eq('id', run2.id).single(), 'saída 2')
ok('servidor: saída na rua, canal "loja" e responsável = quem despachou', r2d.status === 'dispatched' && r2d.dispatch_channel === 'store' && r2d.dispatched_by === (await owner.auth.getUser()).data.user.id
  && (await Promise.all([D1, D5, D6].map((o) => byNumber(o.number)))).every((o) => o.status === 'out_for_delivery'))
ok('Central: "despachada pela loja"', await until(async () => flat(await box2.innerText()).includes('despachada pela loja') ? true : null, 20000) === true)
must(await cour.rpc('courier_update_delivery', { p_delivery: (await delOf(D1.number)).id, p_status: 'delivered' }), 'D1 entregue')
must(await cour.rpc('courier_report_occurrence', { p_delivery: (await delOf(D5.number)).id, p_reason: 'customer_absent' }), 'D5 ausente')
must(await cour.rpc('courier_report_occurrence', { p_delivery: (await delOf(D6.number)).id, p_reason: 'wrong_address', p_note: 'Número não existe' }), 'D6 endereço')
ok('servidor: saída parcialmente concluída com 2 ocorrências', await until(async () => must(await owner.from('delivery_runs').select('status').eq('id', run2.id).single(), 's').status === 'partial' ? true : null) === true)
ok('Central: motivos das ocorrências e "2 pendências"', await until(async () => { const t = flat(await box2.innerText()); return t.includes('Cliente ausente') && t.includes('Endereço incorreto') && t.includes('2 pendências') ? true : null }, 20000) === true)
await box2.getByRole('group', { name: `Resolver o pedido #${D5.number}` }).getByRole('button', { name: 'Nova tentativa' }).click()
const rdlg = desk.getByRole('dialog', { name: `Nova tentativa do pedido #${D5.number}` })
ok('nova tentativa: mostra a ocorrência e o entregador', flat(await rdlg.innerText()).includes('Ocorrência: Cliente ausente'))
await rdlg.getByRole('button', { name: 'Confirmar nova tentativa' }).click()
ok('nova tentativa: aviso', await toast(desk, `Nova tentativa do pedido #${D5.number} com Entregador Saída QA`))
const d5 = await delOf(D5.number)
ok('servidor: parada continua na saída, "Atribuída", sem ocorrência', d5.status === 'assigned' && d5.run_id === run2.id && d5.courier_id === C1
  && must(await owner.from('deliveries').select('occurrence').eq('id', d5.id).single(), 'd5').occurrence === null)
await box2.getByRole('group', { name: `Resolver o pedido #${D6.number}` }).getByRole('button', { name: 'Cancelar pedido' }).click()
const cdlg = desk.getByRole('dialog', { name: `Cancelar o pedido #${D6.number}?` })
await cdlg.getByLabel('Motivo do cancelamento (opcional)').fill('Cliente pediu para cancelar após endereço incorreto')
await cdlg.getByRole('button', { name: 'Cancelar pedido' }).click()
ok('cancelar pedido: aviso', await toast(desk, `Pedido #${D6.number} cancelado`))
ok('servidor: pedido cancelado e parada cancelada; saída aguarda a nova tentativa', (await byNumber(D6.number)).status === 'cancelled' && (await delOf(D6.number)).status === 'cancelled'
  && must(await owner.from('delivery_runs').select('status').eq('id', run2.id).single(), 's').status === 'partial')
must(await cour.rpc('courier_update_delivery', { p_delivery: d5.id, p_status: 'picked_up' }), 'D5 peguei')
must(await cour.rpc('courier_update_delivery', { p_delivery: d5.id, p_status: 'delivered' }), 'D5 entregue')
ok('nova tentativa entregue: saída concluída', await until(async () => must(await owner.from('delivery_runs').select('status').eq('id', run2.id).single(), 's').status === 'closed' ? true : null) === true)
ok('Central: concluída com "Loja ·" e detalhe das paradas', await until(async () => { const t = flat(await done.innerText()); return t.includes(run2.code) && t.includes('Loja ·') && t.includes('2 entregues') && t.includes('1 cancelada') ? true : null }, 20000) === true)
await done.getByRole('button', { name: `Reimprimir a folha da ${run2.code}` }).click()
ok('reimpressão da folha da saída concluída com o LOTE', await until(async () => (await frameText(desk)).includes(run2.code) ? true : null) === true)
const sum = must(await owner.rpc('delivery_runs_summary', { p_tenant: TID, p_from: new Date(Date.now() - 86400000).toISOString(), p_to: new Date(Date.now() + 60000).toISOString() }), 'indicadores')
ok('indicadores reais: saídas concluídas, pedidos despachados e paradas com ocorrência', sum.closed >= 2 && sum.orders_dispatched >= 6 && sum.stops_with_occurrence >= 3, JSON.stringify(sum))
ok('Central: sem rolagem lateral no desktop', await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await desk.screenshot({ path: `${OUT}/06-central-concluidas.png`, fullPage: true })
const mob = await open(devices['iPhone 13'], qa)
await mob.page.goto(`${BASE}/app/${SLUG}/despacho`)
await mob.page.getByRole('heading', { name: 'Central de Despacho', level: 1 }).waitFor({ timeout: 20000 })
await mob.page.getByRole('heading', { name: 'Concluídas hoje' }).waitFor({ timeout: 20000 })
ok('Central no celular: sem rolagem lateral', await mob.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await mob.page.screenshot({ path: `${OUT}/07-central-celular.png`, fullPage: true })
await mob.ctx.close()

// ---------------- Isolamento ----------------
console.log('# Isolamento e permissões')
const anonRuns = await anon.from('delivery_runs').select('id').eq('tenant_id', TID)
ok('visitante não lê saídas', !!anonRuns.error || (anonRuns.data ?? []).length === 0)
ok('visitante não lê o histórico das saídas', (await anon.from('delivery_run_events').select('id').eq('tenant_id', TID)).data?.length === 0 || !!(await anon.from('delivery_run_events').select('id').eq('tenant_id', TID)).error)
ok('visitante não confere código', !!(await anon.rpc('courier_check_code', { p_tenant: TID, p_code: code(D1.number) })).error)
ok('visitante não monta saída', !!(await anon.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [ids[D1.number]] })).error)
ok('visitante não lê a capacidade', !!(await anon.rpc('get_dispatch_settings', { p_tenant: TID })).error)
ok('entregador não monta saída (permissão da loja)', (await cour.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [ids[D1.number]] })).error?.code === '42501')
ok('entregador não despacha pela loja nem troca entregador', (await cour.rpc('store_dispatch_run', { p_run: run2.id })).error?.code === '42501'
  && (await cour.rpc('delivery_run_set_courier', { p_run: run2.id, p_courier: C1 })).error?.code === '42501')
ok('entregador não resolve pendências', (await cour.rpc('resolve_run_stop', { p_delivery: (await delOf(D6.number)).id, p_action: 'cancel' })).error?.code === '42501')
ok('ninguém grava o histórico direto (RLS só leitura)', !!(await owner.from('delivery_run_events').insert({ tenant_id: TID, run_id: run2.id, event_type: 'created' })).error)
ok('entregador só vê as próprias saídas', (must(await cour.from('delivery_runs').select('id, courier_id').eq('tenant_id', TID), 'saídas do entregador')).every((r) => r.courier_id === C1))

ok('sem erros de JavaScript nem diálogos nativos', errors.length === 0, errors.join(' | '))
await pctx.close(); await dctx.close(); await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
