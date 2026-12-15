// E2E de "Minhas rotas" (etapa 5 do Despacho em Lote) contra um backend real, numa loja de QA isolada, no celular do entregador:
// saída LOTE-XXXX com contagem, horários, status e paradas na ordem da loja; Google Maps, Waze e Copiar endereço por parada
// usando só o endereço cadastrado (cidade/UF da loja), com validação (sem número bloqueia o mapa; s/n avisa); sem GPS e sem
// rastreamento; código do talão e QR abrindo a parada durante a rota; os 4 motivos de ocorrência gravados no servidor;
// nova tentativa voltando para o entregador; entrega avulsa; celular pequeno; permissões e isolamento.
// Uso: QA_OWNER_FILE=dono.json QA_COURIER_FILE=entregador.json [ENV_FILE=.env.local]
//      BASE_URL=http://localhost:4173 node scripts/e2e-routes.mjs <slug-qa> <pasta-capturas>
// dono.json / entregador.json: {email,password} de contas de QA (nunca versionar). ENV_FILE aponta para outro backend.
// Travas: só lojas qa-*/teste-* marcadas como teste e de que a conta é dona; a morge (id e slug) é recusada antes de qualquer ação.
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
if (![qa, qaC].every((c) => /^qa\..*@ordena\.test$/.test(c.email))) die('contas precisam ser de QA')
const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const cour = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE || mem.base_role !== 'owner') die('a loja precisa ser de teste e a conta, a dona')
const TID = mem.tenant_id
fs.mkdirSync(OUT, { recursive: true })

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 400)) } return v }
const digit = (n) => { const s = String(n); let sum = 0; for (let i = 0; i < s.length; i++) { let d = +s[s.length - 1 - i]; if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9 } sum += d } return (10 - (sum % 10)) % 10 }
const code = (n) => `${n}-${digit(n)}`
const gmaps = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
const waze = (q) => `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes`

console.log('# Preparação (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 5, payment_methods: ['pix', 'cash'], city: 'Curitiba', state: 'PR' }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.rpc('set_store_pause', { p_tenant: TID, p_minutes: 0 }), 'sem pausa')
if ((must(await owner.from('delivery_runs').select('id').eq('tenant_id', TID), 'saídas')).length) die('a loja de QA já tem saídas: use uma loja nova')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Rota QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Rota QA' }).select().single(), 'categoria')
if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Marmita Rota QA'), 'produto')).length)
  must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Marmita Rota QA', price: 25, is_active: true }).select(), 'produto')
const roles = must(await owner.from('roles').select('id, base_role').eq('tenant_id', TID), 'papéis')
const add = await owner.rpc('add_member', { p_tenant: TID, p_email: qaC.email, p_role_id: roles.find((x) => x.base_role === 'courier').id, p_display_name: 'Entregador Rota QA' })
if (add.error && !/já/i.test(add.error.message)) die(`equipe: ${add.error.message}`)
if ((await cour.auth.signInWithPassword(qaC)).error) die('login do entregador de QA')
const member = must(await owner.from('tenant_users').select('id').eq('tenant_id', TID).eq('user_id', (await cour.auth.getUser()).data.user.id).single(), 'membro')
const C1 = must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: null, p_name: 'Entregador Rota QA', p_phone: '41966661111', p_vehicle: 'Moto', p_member: member.id, p_active: true }), 'entregador')
  ?? must(await owner.from('couriers').select('id').eq('tenant_id', TID).eq('name', 'Entregador Rota QA').single(), 'entregador').id
const C0 = must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: null, p_name: 'Moto Sem Login QA', p_phone: '41966662222', p_vehicle: 'Moto', p_member: null, p_active: true }), 'entregador sem login')
  ?? must(await owner.from('couriers').select('id').eq('tenant_id', TID).eq('name', 'Moto Sem Login QA').single(), 'entregador').id

const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const marmita = sf.products.find((p) => p.name === 'Marmita Rota QA')
const place = async (name, phone, address, pay = 'pix', change = null) => must(await anon.rpc('place_order', { p_slug: SLUG, p_zone_id: null, p_coupon_code: null,
  p_change_for: change, p_notes: null, p_address: address, p_customer_name: name, p_customer_phone: phone, p_fulfillment: 'delivery', p_payment_method: pay,
  p_items: [{ product_id: marmita.id, quantity: 1, addon_ids: [], notes: null }] }), `pedido ${name}`)
const A = (street, number, neighborhood, complement = null, reference = null) => ({ street, number, complement, neighborhood, reference })
const R1 = await place('Ana Rota', '(41) 97777-1111', A('Rua das Rotas', '101', 'Centro', 'Casa 2', 'Portão verde'), 'cash', 50)
const R2 = await place('Bia Sem Número', '(41) 97777-2222', A('Rua das Rotas', '', 'Centro'))
const R3 = await place('Caio Sem Número', '(41) 97777-3333', A('Estrada da Rota', 's/n', 'Batel', null, 'Casa azul depois da ponte'))
const R4 = await place('Duda Rota', '(41) 97777-4444', A('Rua das Rotas', '104', 'Centro'))
const R5 = await place('Edu Rota', '(41) 97777-5555', A('Rua das Rotas', '105', 'Centro'))
const S1 = await place('Fábio Avulso', '(41) 97777-6666', A('Avenida Avulsa', '200', 'Água Verde'))
const X = await place('Gil Outro Entregador', '(41) 97777-7777', A('Rua de Outro', '7', 'Centro'))
const byNumber = async (n) => must(await owner.from('orders').select('id, status, total').eq('tenant_id', TID).eq('number', n).single(), 'pedido')
const ids = {}
for (const o of [R1, R2, R3, R4, R5, S1, X]) {
  const r = await byNumber(o.number); ids[o.number] = r.id
  if (r.status === 'pending') must(await owner.rpc('update_order_status', { p_order: r.id, p_status: 'confirmed' }), 'confirmar')
  must(await owner.rpc('update_order_status', { p_order: r.id, p_status: 'ready' }), 'pronto')
}
const ROUTE = [R1, R2, R3, R4, R5]
const run0 = must(await owner.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: ROUTE.map((o) => ids[o.number]) }), 'saída')
const run = must(await owner.from('delivery_runs').select('id, code, status').eq('tenant_id', TID).single(), 'saída')
must(await owner.rpc('assign_delivery', { p_order: ids[S1.number], p_courier: C1 }), 'avulsa')
must(await owner.rpc('assign_delivery', { p_order: ids[X.number], p_courier: C0 }), 'outro entregador')
ok('saída LOTE montada com 5 paradas na ordem da loja, 1 avulsa e 1 de outro entregador', /^LOTE-\d{4,}$/.test(run.code) && run.status === 'open' && !!run0)
const delOf = async (n) => (await owner.from('deliveries').select('id, status, courier_id, run_id, run_position, occurrence, occurrence_at, notes').eq('order_id', ids[n]).maybeSingle()).data
const D = {}; for (const o of [...ROUTE, S1, X]) D[o.number] = (await delOf(o.number)).id

const browser = await chromium.launch()
const errors = []
async function open(ctxOpt) {
  const ctx = await browser.newContext({ ...ctxOpt, permissions: ['clipboard-read', 'clipboard-write'] })
  // sem GPS: qualquer chamada de geolocalização fica registrada (e o teste exige zero)
  await ctx.addInitScript(() => {
    window.__geo = 0
    const g = { getCurrentPosition: () => { window.__geo++ }, watchPosition: () => { window.__geo++; return 0 }, clearWatch: () => {} }
    Object.defineProperty(navigator, 'geolocation', { configurable: true, get: () => g })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) })
  page.on('dialog', (d) => { errors.push(`diálogo nativo: ${d.message()}`); d.dismiss() })
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, '')}`) })
  const outside = []
  page.on('request', (r) => { const h = new URL(r.url()).hostname; if (/google|waze|maps|geoloc/i.test(h)) outside.push(h) })
  await page.goto(`${BASE}/entrar`)
  await page.getByLabel('E-mail').fill(qaC.email); await page.getByLabel('Senha').fill(qaC.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  return { ctx, page, outside }
}
const toast = async (page, text) => page.getByRole('region', { name: 'Notificações' }).getByText(text).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
const ME = `${BASE}/app/${SLUG}/minhas-entregas`

// ---------------- Conferência e saída ----------------
console.log('# Entregador (iPhone 13): conferência pelo QR e confirmação da saída')
const { ctx, page: phone, outside } = await open(devices['iPhone 13'])
await phone.goto(`${ME}?conferir=${code(R1.number)}`)
const check = phone.getByRole('region', { name: 'Saída para conferir' })
await check.waitFor({ timeout: 20000 })
ok('conferência mostra o LOTE, a contagem e a hora da montagem', await until(async () => { const t = flat(await check.innerText()); return t.includes(`${run.code} · 5 pedidos · montada`) ? true : null }) === true)
ok('QR do talão na montagem: confere o pacote e limpa o endereço', await toast(phone, `Pacote #${R1.number} conferido (parada 1)`) && !phone.url().includes('conferir='))
for (const o of ROUTE.slice(1)) must(await cour.rpc('courier_check_code', { p_tenant: TID, p_code: code(o.number) }), 'conferir')
await phone.reload()
const confirm = phone.getByRole('button', { name: 'Confirmar saída · 5 pacotes' })
await confirm.waitFor({ timeout: 20000 })
await confirm.click()
ok('saída confirmada pelo entregador', await toast(phone, 'Saída confirmada: 5 paradas. Boa rota!'))

// ---------------- Rota na rua ----------------
console.log('# Minhas rotas: LOTE, contagem, horários, status e paradas em ordem')
const route = phone.getByRole('article', { name: `Rota ${run.code}` })
await route.waitFor({ timeout: 20000 })
const rt = flat(await route.innerText())
ok('cabeçalho: LOTE, "Na rua", 5 pedidos, 5 a entregar', rt.includes(run.code) && rt.includes('Na rua') && rt.includes('5 pedidos · 5 a entregar'), rt.slice(0, 200))
ok('horários: montada e saiu (HH:MM)', /montada \d{2}:\d{2} · saiu \d{2}:\d{2}/.test(rt), rt.slice(0, 200))
ok('próxima parada: a 1ª da ordem da loja', rt.includes(`Próxima: parada 1 · pedido #${R1.number}`))
const ent = (n) => phone.getByRole('listitem', { name: `Entrega do pedido #${n}` })
const order = await phone.getByRole('listitem', { name: /^Entrega do pedido #/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
ok('paradas na ordem da loja e a avulsa por último', JSON.stringify(order) === JSON.stringify([...ROUTE, S1].map((o) => `Entrega do pedido #${o.number}`)), JSON.stringify(order))
ok('selos "Parada N de 5" e seção de entregas avulsas', flat(await ent(R4.number).innerText()).includes('Parada 4 de 5') && await phone.getByRole('heading', { name: 'Entregas avulsas' }).isVisible())

console.log('# Google Maps, Waze e Copiar endereço (endereço cadastrado, cidade/UF da loja)')
const q1 = 'Rua das Rotas, 101, Centro, Curitiba - PR'
const g1 = ent(R1.number).getByRole('link', { name: 'Abrir a parada 1 no Google Maps' })
const w1 = ent(R1.number).getByRole('link', { name: 'Abrir a parada 1 no Waze' })
ok('Google Maps: link oficial de busca só com o endereço digitado', await g1.getAttribute('href') === gmaps(q1), await g1.getAttribute('href'))
ok('Waze: deep link oficial com navegação, sem coordenadas', await w1.getAttribute('href') === waze(q1) && !(await w1.getAttribute('href')).includes('ll='), await w1.getAttribute('href'))
ok('abrem fora do ORDENA (nova aba, sem referrer)', await g1.getAttribute('target') === '_blank' && (await w1.getAttribute('rel')).includes('noreferrer'))
await ent(R1.number).getByRole('button', { name: 'Copiar o endereço da parada 1' }).click()
const copied = 'Rua das Rotas, 101 - Casa 2, Centro, Curitiba - PR'
ok('Copiar: aviso com o endereço completo', await toast(phone, `Endereço copiado: ${copied}`))
ok('Copiar: área de transferência com o endereço completo', await phone.evaluate(() => navigator.clipboard.readText()) === copied)
const e2 = ent(R2.number)
ok('sem número: avisa "Endereço incompleto: falta o número"', flat(await e2.innerText()).includes('Endereço incompleto: falta o número'))
ok('sem número: Google Maps e Waze desativados (sem link)', await e2.getByRole('link').filter({ hasText: /Google Maps|Waze/ }).count() === 0
  && await e2.getByRole('button', { name: /^Google Maps indisponível/ }).isDisabled() && await e2.getByRole('button', { name: /^Waze indisponível/ }).isDisabled())
ok('sem número: Copiar continua disponível', await e2.getByRole('button', { name: 'Copiar o endereço da parada 2' }).isEnabled())
const e3 = ent(R3.number)
ok('s/n: abre no mapa com aviso para conferir a referência', flat(await e3.innerText()).includes('Endereço sem número (s/n): confira a referência')
  && await e3.getByRole('link', { name: 'Abrir a parada 3 no Google Maps' }).getAttribute('href') === gmaps('Estrada da Rota, s/n, Batel, Curitiba - PR'))
ok('avulsa também tem Google Maps e Waze', await ent(S1.number).getByRole('link', { name: `Abrir o pedido #${S1.number} no Google Maps` }).getAttribute('href') === gmaps('Avenida Avulsa, 200, Água Verde, Curitiba - PR'))
const heights = await ent(R1.number).evaluate((el) => [...el.querySelectorAll('a, button')].map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height)]))
ok('botões grandes para uma mão no toque (≥ 48 px; principal ≥ 56 px)', heights.every(([, h]) => h >= 48) && heights.some(([t, h]) => t === 'Entregue' && h >= 56), JSON.stringify(heights))

console.log('# Código do talão e QR abrem a parada durante a rota')
const find = phone.getByLabel('Código do talão da parada')
await find.fill(code(R4.number))
await phone.getByRole('button', { name: 'Abrir parada' }).click()
ok('código digitado: aviso com LOTE e posição', await toast(phone, `${run.code} · parada 4 de 5: pedido #${R4.number}`))
ok('código digitado: a parada fica em foco e destacada', await until(async () => (await phone.evaluate(() => document.activeElement?.id)) === `parada-${D[R4.number]}` ? true : null) === true
  && (await ent(R4.number).getAttribute('class')).includes('ring-4'))
await find.fill('123-5'); await phone.getByRole('button', { name: 'Abrir parada' }).click()
ok('código com dígito errado: recusado na hora', await toast(phone, 'Código inválido: confira os números do talão'))
await find.fill(code(X.number)); await phone.getByRole('button', { name: 'Abrir parada' }).click()
ok('pacote de outro entregador: não abre', await toast(phone, `O pedido #${X.number} não está nas suas entregas`))
await phone.goto(`${ME}?conferir=${code(R5.number)}`)
ok('QR do talão na rota: abre a parada certa', await toast(phone, `${run.code} · parada 5 de 5: pedido #${R5.number}`)
  && await until(async () => (await phone.evaluate(() => document.activeElement?.id)) === `parada-${D[R5.number]}` ? true : null) === true)
ok('QR na rota: o código sai do endereço', !phone.url().includes('conferir='))
ok('sem rolagem lateral', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await phone.screenshot({ path: `${OUT}/01-minhas-rotas.png`, fullPage: true })

console.log('# Entregue e os 4 motivos de ocorrência')
await ent(R1.number).getByRole('button', { name: 'Entregue', exact: true }).click()
ok('entregue: a parada vira linha de desfecho e a próxima passa a ser a 2', await toast(phone, 'Entrega concluída')
  && await until(async () => (await phone.getByRole('listitem', { name: `Parada 1: pedido #${R1.number}, Entregue` }).count()) === 1
    && flat(await route.innerText()).includes(`Próxima: parada 2 · pedido #${R2.number}`) ? true : null) === true)
const reasons = [
  [R2, 'Endereço incorreto', 'wrong_address', 'Número não informado'],
  [R3, 'Cliente ausente', 'customer_absent', ''],
  [R4, 'Recusada', 'refused', ''],
  [R5, 'Problema na entrega', 'delivery_problem', 'Pneu furado'],
]
for (const [o, label, key, note] of reasons) {
  await ent(o.number).getByRole('button', { name: 'Não entregue' }).click()
  const dlg = phone.getByRole('dialog', { name: `Não entregue: pedido #${o.number}` })
  await dlg.waitFor({ timeout: 10000 })
  const save = dlg.getByRole('button', { name: 'Registrar ocorrência' })
  if (o === R2) ok('ocorrência: os 4 motivos e confirmar só depois de escolher', JSON.stringify(await dlg.getByRole('radio').evaluateAll((els) => els.map((e) => e.querySelector('.font-semibold')?.textContent)))
    === JSON.stringify(['Cliente ausente', 'Endereço incorreto', 'Recusada', 'Problema na entrega']) && await save.isDisabled())
  await dlg.getByRole('radio', { name: new RegExp(`^${label}`) }).click()
  if (key === 'delivery_problem') ok('"Problema na entrega" exige descrever o que aconteceu', await save.isDisabled())
  if (note) await dlg.getByRole('textbox').fill(note)
  await save.click()
  ok(`ocorrência "${label}": aviso e a parada sai da lista`, await toast(phone, `Pedido #${o.number}: não entregue (${label}). A loja decide o próximo passo.`)
    && await ent(o.number).waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false))
  const d = await delOf(o.number)
  ok(`servidor: "${label}" gravado na parada (${key})`, d.status === 'failed' && d.occurrence === key && !!d.occurrence_at
    && (note ? d.notes === `${key === 'wrong_address' ? 'Endereço incorreto' : 'Problema na entrega'}: ${note}` : true), JSON.stringify(d))
}
const partial = await until(async () => { const r = must(await owner.from('delivery_runs').select('status').eq('id', run.id).single(), 's'); return r.status === 'partial' ? r : null })
ok('servidor: saída parcialmente concluída; pedidos não entregues seguem com a loja', !!partial
  && (await Promise.all([R2, R3, R4, R5].map((o) => byNumber(o.number)))).every((x) => x.status === 'out_for_delivery'))
const ended = phone.getByRole('listitem', { name: `${run.code}: Parcialmente concluída` })
ok('rota encerrada vai para "Rotas de hoje encerradas" com o desfecho', await until(async () => (await ended.count()) === 1 ? true : null) === true
  && flat(await ended.innerText()).includes('5 pedidos · 1 entregue · 4 não entregues') && await route.count() === 0)

console.log('# Nova tentativa pela loja volta para a rota do entregador')
must(await owner.rpc('resolve_run_stop', { p_delivery: D[R3.number], p_action: 'retry' }), 'nova tentativa')
await route.waitFor({ timeout: 20000 })
const rt2 = flat(await route.innerText())
ok('rota volta como "Parcialmente concluída" com a parada da nova tentativa', rt2.includes('Parcialmente concluída') && await ent(R3.number).getByRole('button', { name: 'Peguei o pedido' }).isVisible(), rt2.slice(0, 200))
ok('paradas encerradas mostram o motivo da ocorrência', await phone.getByRole('listitem', { name: `Parada 2: pedido #${R2.number}, Não entregue · Endereço incorreto` }).count() === 1
  && await phone.getByRole('listitem', { name: `Parada 5: pedido #${R5.number}, Não entregue · Problema na entrega` }).count() === 1)
await phone.goto(`${ME}?conferir=${code(R3.number)}`)
ok('QR da nova tentativa abre a parada', await toast(phone, `${run.code} · parada 3 de 5: pedido #${R3.number}`))
await ent(R3.number).getByRole('button', { name: 'Peguei o pedido' }).click()
await ent(R3.number).getByRole('button', { name: 'Entregue', exact: true }).click()
ok('nova tentativa entregue no servidor', await until(async () => (await delOf(R3.number)).status === 'delivered' ? true : null) === true)
await ent(S1.number).getByRole('button', { name: 'Peguei o pedido' }).click()
await ent(S1.number).getByRole('button', { name: 'Entregue', exact: true }).click()
ok('entrega avulsa: fluxo de sempre até "Entregue"', await until(async () => (await delOf(S1.number)).status === 'delivered' ? true : null) === true)
ok('sem entregas em andamento: lista vazia e rota nas encerradas', await phone.getByText('Nenhuma entrega atribuída a você').waitFor({ timeout: 15000 }).then(() => true, () => false)
  && await ended.count() === 1)
await phone.screenshot({ path: `${OUT}/02-rotas-encerradas.png`, fullPage: true })
ok('sem GPS e sem rastreamento: nenhuma geolocalização e nenhuma chamada a mapas', await phone.evaluate(() => window.__geo) === 0 && outside.length === 0, JSON.stringify(outside))
await ctx.close()

console.log('# Celular pequeno (iPhone SE)')
// nova saída curta só para a tela pequena
const Y = await place('Hugo Tela Pequena', '(41) 97777-8888', A('Rua Comprida de Nome Bem Longo Para Testar Quebra', '1234', 'Jardim das Américas'))
const yId = (await byNumber(Y.number)).id
must(await owner.rpc('update_order_status', { p_order: yId, p_status: 'confirmed' }), 'confirmar'); must(await owner.rpc('update_order_status', { p_order: yId, p_status: 'ready' }), 'pronto')
const run2 = must(await owner.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [yId] }), 'saída 2')
must(await cour.rpc('courier_check_code', { p_tenant: TID, p_code: code(Y.number) }), 'conferir')
must(await cour.rpc('dispatch_delivery_run', { p_run: run2.id ?? must(await owner.from('delivery_runs').select('id').eq('tenant_id', TID).eq('status', 'open').single(), 's').id }), 'sair')
const se = await open(devices['iPhone SE'])
await se.page.goto(ME)
await se.page.getByRole('listitem', { name: `Entrega do pedido #${Y.number}` }).waitFor({ timeout: 20000 })
ok('iPhone SE: sem rolagem lateral e botões de mapa lado a lado', await se.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  && await se.page.getByRole('group', { name: 'Navegação até a parada 1' }).evaluate((g) => { const b = [...g.children].map((x) => x.getBoundingClientRect()); return b.length === 3 && b.every((r) => Math.abs(r.top - b[0].top) < 2 && r.height >= 48) }))
await se.page.screenshot({ path: `${OUT}/03-iphone-se.png`, fullPage: true })
await se.ctx.close()

console.log('# Permissões e isolamento')
const other = await cour.rpc('courier_report_occurrence', { p_delivery: D[X.number], p_reason: 'refused' })
ok('entregador não registra ocorrência em entrega de outro', !!other.error && (await delOf(X.number)).occurrence === null && (await delOf(X.number)).status === 'assigned', other.error?.message)
ok('motivo fora dos 4 é recusado pelo servidor', (await cour.rpc('courier_report_occurrence', { p_delivery: D[S1.number], p_reason: 'gps' })).error?.message === 'Motivo inválido')
ok('entregador só lê as próprias entregas e saídas', (must(await cour.from('deliveries').select('courier_id').eq('tenant_id', TID), 'entregas')).every((d) => d.courier_id === C1)
  && (must(await cour.from('delivery_runs').select('courier_id').eq('tenant_id', TID), 'saídas')).every((r) => r.courier_id === C1))
const anonD = await anon.from('deliveries').select('id').eq('tenant_id', TID); const anonR = await anon.from('delivery_runs').select('id').eq('tenant_id', TID)
ok('anônimo não lê entregas nem saídas (recusado ou vazio)', (!!anonD.error || anonD.data.length === 0) && (!!anonR.error || anonR.data.length === 0))
ok('sem erros de JavaScript, diálogos nativos ou HTTP 5xx', errors.length === 0, JSON.stringify(errors.slice(0, 5)))

await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
