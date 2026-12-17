// E2E das telas de funcionários (Design System, Fase E) contra o backend REAL, numa loja de QA isolada:
// Cozinha (login com papel Cozinha) e Minhas entregas (login com papel Entregador), mais a tela Entregas do dono.
// Uso: QA_OWNER_FILE=dono.json QA_KITCHEN_FILE=cozinha.json QA_COURIER_FILE=entregador.json BASE_URL=http://localhost:4173 \
//      node scripts/e2e-staff.mjs <slug-qa> <pasta-capturas>
// Os arquivos têm {email,password} de contas de QA (nunca versionar). O dono adiciona as outras duas contas à equipe.
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const read = (f) => JSON.parse(fs.readFileSync(process.env[f], 'utf8'))
const qa = { owner: read('QA_OWNER_FILE'), kitchen: read('QA_KITCHEN_FILE'), courier: read('QA_COURIER_FILE') }
for (const v of Object.values(qa)) if (!/@ordena\.test$/.test(v.email)) die('as contas precisam ser de QA (@ordena.test)')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const anon = client(); const kitchenSb = client(); const courierSb = client()
if ((await owner.auth.signInWithPassword(qa.owner)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE || mem.base_role !== 'owner') die('a loja precisa ser de teste e a conta, a dona')
const TID = mem.tenant_id

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
fs.mkdirSync(OUT, { recursive: true })

console.log('# Preparação (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 5, payment_methods: ['pix', 'cash'] }).eq('tenant_id', TID).select(), 'configurações')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Equipe QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Equipe QA' }).select().single(), 'categoria')
for (const [name, price] of [['Lanche QA', 30], ['Suco QA', 8]])
  if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', name), name)).length)
    must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name, price, is_active: true }).select(), name)
const roles = must(await owner.from('roles').select('id, base_role').eq('tenant_id', TID), 'papéis')
for (const [who, base, display] of [['kitchen', 'kitchen', 'Cozinha QA'], ['courier', 'courier', 'Entregador QA']]) {
  const r = await owner.rpc('add_member', { p_tenant: TID, p_email: qa[who].email, p_role_id: roles.find((x) => x.base_role === base).id, p_display_name: display })
  if (r.error && !/já/i.test(r.error.message)) die(`equipe (${who}): ${r.error.message}`)
}
if ((await kitchenSb.auth.signInWithPassword(qa.kitchen)).error || (await courierSb.auth.signInWithPassword(qa.courier)).error) die('login da equipe de QA')
const courierUser = (await courierSb.auth.getUser()).data.user.id
const member = must(await owner.from('tenant_users').select('id').eq('tenant_id', TID).eq('user_id', courierUser).single(), 'membro entregador')
const existing = (await owner.from('couriers').select('id').eq('tenant_id', TID).eq('tenant_user_id', member.id).maybeSingle()).data
const courierId = must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: existing?.id ?? null, p_name: 'Entregador QA', p_phone: '41966665555',
  p_vehicle: 'Moto', p_member: member.id, p_active: true }), 'entregador') ?? existing?.id
// reexecução: encerra pedidos em aberto (só nesta loja de QA)
for (const o of must(await owner.from('orders').select('id').eq('tenant_id', TID).in('status', ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery']), 'abertos'))
  must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'cancelled', p_note: 'limpeza do E2E' }), 'cancelar anterior')

const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const lanche = sf.products.find((p) => p.name === 'Lanche QA'); const suco = sf.products.find((p) => p.name === 'Suco QA')
const place = async (o) => must(await anon.rpc('place_order', { p_slug: SLUG, p_zone_id: null, p_coupon_code: null, p_change_for: null, p_notes: null, p_address: null,
  p_items: [{ product_id: lanche.id, quantity: 1, addon_ids: [], notes: 'sem cebola' }, { product_id: suco.id, quantity: 2, addon_ids: [], notes: null }], ...o }), 'pedido')
const addr = { street: 'Rua de Teste', number: '10', complement: 'Casa 2', neighborhood: 'Centro', reference: 'Portão azul' }
const D1 = await place({ p_customer_name: 'Cliente Entrega Um', p_customer_phone: '(41) 98888-7777', p_fulfillment: 'delivery', p_payment_method: 'cash', p_address: addr, p_change_for: 100 })
const D2 = await place({ p_customer_name: 'Cliente Entrega Dois', p_customer_phone: '(41) 97777-6666', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr })
const P = await place({ p_customer_name: 'Cliente Retirada', p_customer_phone: '(41) 96666-5555', p_fulfillment: 'pickup', p_payment_method: 'pix' })
const M = must(await owner.rpc('create_manual_order', { p_tenant: TID, p_customer_name: 'Mesa 4', p_customer_phone: '41955554444', p_fulfillment: 'dine_in', p_payment_method: 'cash',
  p_items: [{ product_id: lanche.id, quantity: 1, addon_ids: [], notes: null }], p_address: null }), 'pedido na mesa')
const num = async (id) => must(await owner.from('orders').select('number, status, total').eq('id', id).single(), 'pedido')
const mOrder = await num(typeof M === 'string' ? M : M.id ?? M.order_id)
const byNumber = async (n) => must(await owner.from('orders').select('id, status, total').eq('tenant_id', TID).eq('number', n).single(), 'pedido')
for (const n of [D1.number, D2.number, P.number, mOrder.number]) {
  const o = await byNumber(n)
  if (o.status === 'pending') must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'confirmed' }), 'confirmar')
}
ok('4 pedidos confirmados (2 entregas, 1 retirada, 1 na mesa)', (await Promise.all([D1.number, D2.number, P.number, mOrder.number].map(byNumber))).every((o) => o.status === 'confirmed'))

const browser = await chromium.launch()
async function login(ctxOpt, who) {
  const ctx = await browser.newContext({ ...ctxOpt, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', (e) => errs.push(e.message))
  const native = []; page.on('dialog', (d) => { native.push(d.message()); d.dismiss() })
  await page.goto(BASE + '/entrar')
  await page.getByLabel('E-mail').fill(qa[who].email); await page.getByLabel('Senha').fill(qa[who].password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app/, { timeout: 20000 })
  return { ctx, page, errs, native }
}
const card = (page, n) => page.getByRole('listitem', { name: `Pedido #${n}`, exact: true })

// ---------------- Cozinha ----------------
for (const [dev, opt] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['iphone', devices['iPhone 13']]]) {
  console.log(`# Cozinha (papel Cozinha) — ${dev}`)
  const { ctx, page, errs, native } = await login(opt, 'kitchen')
  await page.clock.install()
  await page.goto(`${BASE}/app/${SLUG}/cozinha`)
  await page.getByRole('heading', { name: 'Cozinha' }).waitFor({ timeout: 20000 })
  await card(page, mOrder.number).waitFor({ timeout: 20000 })
  const txt = async (n) => flat(await card(page, n).innerText())
  ok('pedido na mesa aparece como "No local", nunca como retirada', (await txt(mOrder.number)).includes('No local') && !/retirada/i.test(await txt(mOrder.number)), await txt(mOrder.number))
  ok('retirada aparece como "Retirada"', (await txt(P.number)).includes('Retirada'))
  ok('entrega aparece como "Entrega"', (await txt(D1.number)).includes('Entrega'))
  ok('item com observação destacada', (await txt(D1.number)).includes('Obs.: sem cebola'))
  ok('cozinha não vê telefone nem endereço do cliente', !(await page.locator('main').innerText()).includes('98888') && !(await page.locator('main').innerText()).includes('Rua de Teste'))
  ok('seção "A preparar" com os 4 pedidos', flat(await page.getByRole('region', { name: /A preparar/ }).innerText()).match(/A preparar\s*4/) !== null)
  const espera = () => card(page, mOrder.number).getByTestId('espera').innerText()
  const before = await espera()
  await page.clock.fastForward('16:00')
  await page.waitForTimeout(300)
  const after16 = await espera()
  ok('tempo de espera anda sozinho (16 min depois)', /há 1[5-7] min/.test(after16) && after16 !== before, `${before} → ${after16}`)
  await page.clock.fastForward('29:00')
  await page.waitForTimeout(300)
  const after45 = await espera()
  const tone = await card(page, mOrder.number).evaluate((e) => getComputedStyle(e).borderLeftColor)
  ok('passou de 40 min: cartão em atenção (borda âmbar)', /há 4[4-6] min/.test(after45) && tone !== 'rgb(231, 229, 228)', `${after45} ${tone}`)
  const btns = await card(page, mOrder.number).getByRole('button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  ok('botões da cozinha com 44 px', btns.length === 2 && btns.every((h) => h >= 44), btns.join(','))
  if (dev === 'iphone') {
    const bar = page.getByRole('navigation', { name: 'Atalhos' })
    ok('celular: atalho "Cozinha" na barra de baixo para o papel Cozinha', await bar.getByRole('link', { name: 'Cozinha' }).isVisible())
    await card(page, mOrder.number).getByRole('button', { name: 'Iniciar preparo' }).click()
    await page.getByRole('region', { name: /Em preparo/ }).getByRole('listitem', { name: `Pedido #${mOrder.number}` }).waitFor({ timeout: 15000 })
    ok('"Iniciar preparo" leva o pedido para "Em preparo" (servidor)', (await byNumber(mOrder.number)).status === 'preparing')
    await card(page, mOrder.number).getByRole('button', { name: 'Pronto' }).click()
    await page.getByRole('region', { name: /Prontos/ }).getByRole('listitem', { name: `Pedido #${mOrder.number}` }).waitFor({ timeout: 15000 })
    ok('"Pronto" leva o pedido para "Prontos" (servidor) e some o botão', (await byNumber(mOrder.number)).status === 'ready' && await card(page, mOrder.number).getByRole('button').count() === 0)
  }
  ok('sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  ok('sem diálogos nativos e sem erros de JavaScript', native.length === 0 && errs.length === 0, native.concat(errs).join(' | '))
  await page.screenshot({ path: `${OUT}/cozinha-${dev}.png`, fullPage: true })
  await ctx.close()
}

// ---------------- Entregador ----------------
console.log('# Entregador (papel Entregador) — iPhone')
const d1 = await byNumber(D1.number); const d2 = await byNumber(D2.number)
must(await owner.rpc('assign_delivery', { p_order: d1.id, p_courier: courierId }), 'atribuir 1')
must(await owner.rpc('assign_delivery', { p_order: d2.id, p_courier: courierId }), 'atribuir 2')
{
  const { ctx, page, errs, native } = await login(devices['iPhone 13'], 'courier')
  await page.goto(`${BASE}/app/${SLUG}/minhas-entregas`)
  await page.getByRole('heading', { name: 'Minhas entregas' }).waitFor({ timeout: 20000 })
  const ent = (n) => page.getByRole('listitem', { name: `Entrega do pedido #${n}` })
  await ent(D1.number).waitFor({ timeout: 20000 })
  const t1 = flat(await ent(D1.number).innerText())
  ok('telefone formatado (41) 98888-7777', t1.includes('(41) 98888-7777'), t1)
  ok('ligação com DDI do Brasil', (await ent(D1.number).getByRole('link', { name: /Ligar para/ }).getAttribute('href')) === 'tel:+5541988887777')
  ok('endereço numa linha e links de mapa (Google Maps e Waze)', t1.includes('Rua de Teste, 10 - Casa 2 - Centro') && await ent(D1.number).getByRole('link', { name: `Abrir o pedido #${D1.number} no Google Maps` }).isVisible()
    && await ent(D1.number).getByRole('link', { name: `Abrir o pedido #${D1.number} no Waze` }).isVisible())
  ok('cobrança em dinheiro com troco a levar', t1.includes(`Cobrar ${brl(d1.total)}`) && t1.includes(`levar ${brl(100 - Number(d1.total))}`), t1)
  ok('entrega paga por Pix também mostra o que cobrar', flat(await ent(D2.number).innerText()).includes('Pix'))
  const sizes = await ent(D1.number).locator('a,button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  ok('comandos com alvo de toque ≥ 44 px', sizes.every((h) => h >= 44), sizes.join(','))
  await ent(D1.number).getByRole('button', { name: 'Peguei o pedido' }).click()
  await page.waitForTimeout(800)
  ok('"Peguei o pedido": entrega em rota e pedido saiu para entrega (servidor)', (await byNumber(D1.number)).status === 'out_for_delivery')
  // Não entregue: diálogo próprio com o motivo; Esc/Voltar não registra nada
  await ent(D1.number).getByRole('button', { name: 'Não entregue' }).click()
  const conf = page.getByRole('dialog', { name: `Não entregue: pedido #${D1.number}` })
  await conf.waitFor({ timeout: 5000 })
  ok('"Não entregue" pede o motivo num diálogo próprio (sem diálogo nativo)', (await conf.getByRole('radio').count()) === 4 && native.length === 0)
  ok('nada é registrado sem escolher o motivo', await conf.getByRole('button', { name: 'Registrar ocorrência' }).isDisabled())
  await page.keyboard.press('Escape'); await conf.waitFor({ state: 'detached' })
  const st = must(await owner.from('deliveries').select('status').eq('order_id', d1.id).order('assigned_at', { ascending: false }).limit(1).single(), 'entrega')
  ok('cancelar a confirmação não registra nada', st.status === 'picked_up', st.status)
  await ent(D1.number).getByRole('button', { name: 'Não entregue' }).click()
  await conf.getByRole('radio', { name: /^Cliente ausente/ }).click()
  await conf.getByRole('button', { name: 'Registrar ocorrência' }).click()
  // com o diálogo aberto o fundo fica fora da árvore de acessibilidade (Radix): espere o diálogo fechar antes de olhar a lista
  await conf.waitFor({ state: 'detached', timeout: 15000 })
  await ent(D1.number).waitFor({ state: 'detached', timeout: 15000 })
  const st2 = must(await owner.from('deliveries').select('status').eq('order_id', d1.id).order('assigned_at', { ascending: false }).limit(1).single(), 'entrega')
  ok('confirmado: entrega registrada como não entregue (servidor) e sai da lista', st2.status === 'failed')
  await ent(D2.number).getByRole('button', { name: 'Peguei o pedido' }).click()
  await ent(D2.number).getByRole('button', { name: 'Entregue', exact: true }).click()
  await ent(D2.number).waitFor({ state: 'detached', timeout: 15000 })
  ok('"Entregue" conclui o pedido (servidor)', (await byNumber(D2.number)).status === 'delivered')
  const rec = page.getByRole('region', { name: 'Recentes' })
  await rec.getByText('Não entregue').first().waitFor({ timeout: 10000 })
  const rt = flat(await rec.innerText())
  ok('recentes em português: "Não entregue" e "Entregue"', rt.includes(`#${D1.number}`) && rt.includes('Não entregue') && rt.includes('Entregue'), rt)
  ok('nenhum status em inglês na tela', !/\b(failed|picked_up|assigned|delivered)\b/.test(await page.locator('main').innerText()))
  ok('celular: atalho "Minhas entregas" na barra de baixo', await page.getByRole('navigation', { name: 'Atalhos' }).getByRole('link', { name: 'Minhas entregas' }).isVisible())
  ok('sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  ok('sem diálogos nativos e sem erros de JavaScript', native.length === 0 && errs.length === 0, native.concat(errs).join(' | '))
  await page.screenshot({ path: `${OUT}/entregador-iphone.png`, fullPage: true })
  await ctx.close()
}

// ---------------- Entregas (dono) ----------------
console.log('# Entregas (dono) — desktop')
{
  const { ctx, page, errs } = await login({ viewport: { width: 1280, height: 860 } }, 'owner')
  await page.goto(`${BASE}/app/${SLUG}/entregas`)
  await page.getByRole('heading', { name: 'Entregas' }).waitFor({ timeout: 20000 })
  await page.getByText(`#${D1.number}`).waitFor({ timeout: 20000 })
  // nome e telefone do entregador vêm de uma segunda consulta: espera a lista terminar de carregar
  await page.getByText('Carregando entregadores…').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {})
  await page.getByText('Entregador QA').first().waitFor({ timeout: 20000 }).catch(() => {})
  const m = flat(await page.locator('main').innerText())
  ok('entrega não feita aparece como "Não entregue" para a loja decidir', m.includes('Não entregue · Entregador QA') && !m.includes('Falhou'), m.slice(0, 400))
  ok('telefone do entregador formatado', m.includes('(41) 96666-5555'))
  const sel = page.getByRole('combobox', { name: `Entregador do pedido ${D1.number}` })
  ok('após "Não entregue" a loja pode reatribuir', await sel.isVisible() && (await sel.locator('option').first().innerText()).includes('Reatribuir'))
  await sel.selectOption({ label: 'Entregador QA' })
  await page.waitForTimeout(1500)
  const st3 = must(await owner.from('deliveries').select('status').eq('order_id', d1.id).single(), 'entrega')
  ok('reatribuição volta a entrega para "Atribuída" (servidor)', st3.status === 'assigned', st3.status)
  // a lista recarrega depois da resposta do servidor: espera o texto (em produção a volta é mais lenta)
  ok('tela mostra "Atribuída · Entregador QA"', await page.getByText('Atribuída · Entregador QA').waitFor({ timeout: 10000 }).then(() => true).catch(() => false))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await page.screenshot({ path: `${OUT}/entregas-desktop.png`, fullPage: true })
  await ctx.close()
}
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
