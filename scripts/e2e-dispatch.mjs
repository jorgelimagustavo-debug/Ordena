// E2E do Despacho de Entregas em Lote + Código no Talão (migração 0036) contra o backend REAL, numa loja de QA isolada:
// talão de entrega com código + QR (retirada sem), montagem e ordem da saída em Entregas, folha impressa,
// conferência pelo código e pelo link do QR (inclusive passando pelo login) no celular do entregador, confirmação da saída,
// avisos wa.me depois da saída, paradas na ordem da loja, encerramento automático e isolamento. Sem GPS.
// Uso: QA_OWNER_FILE=dono.json QA_COURIER_FILE=entregador.json BASE_URL=http://localhost:4173 node scripts/e2e-dispatch.mjs <slug-qa> <pasta-capturas>
// dono.json / entregador.json: {email,password} de contas de QA (nunca versionar).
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
const qaC = JSON.parse(fs.readFileSync(process.env.QA_COURIER_FILE, 'utf8'))
if (!/^qa\..*@ordena\.test$/.test(qa.email) || !/^qa\..*@ordena\.test$/.test(qaC.email)) die('contas precisam ser de QA')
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
const prev = must(await owner.from('delivery_runs').select('id, status').eq('tenant_id', TID).in('status', ['open', 'dispatched']), 'saídas')
if (prev.some((r) => r.status === 'dispatched')) die('a loja de QA tem saída na rua: use uma loja nova')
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
must(await owner.rpc('upsert_courier', { p_tenant: TID, p_id: idOf('Moto Sem Login QA'), p_name: 'Moto Sem Login QA', p_phone: '41966662222', p_vehicle: 'Moto', p_member: null, p_active: true }), 'entregador sem login')

const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const marmita = sf.products.find((p) => p.name === 'Marmita QA')
const place = async (o) => must(await anon.rpc('place_order', { p_slug: SLUG, p_zone_id: null, p_coupon_code: null, p_change_for: null, p_notes: null, p_address: null,
  p_items: [{ product_id: marmita.id, quantity: 1, addon_ids: [], notes: null }], ...o }), 'pedido')
const addr = (n) => ({ street: 'Rua da Saída', number: String(n), complement: null, neighborhood: 'Centro', reference: n === 1 ? 'Portão verde' : null })
const D1 = await place({ p_customer_name: 'Ana Saída', p_customer_phone: '(41) 98888-1111', p_fulfillment: 'delivery', p_payment_method: 'cash', p_address: addr(1), p_change_for: 50 })
const D2 = await place({ p_customer_name: 'Bruno Saída', p_customer_phone: '(41) 98888-2222', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(2) })
const D3 = await place({ p_customer_name: 'Carla Saída', p_customer_phone: '(41) 98888-3333', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(3) })
const D4 = await place({ p_customer_name: 'Davi Individual', p_customer_phone: '(41) 98888-4444', p_fulfillment: 'delivery', p_payment_method: 'pix', p_address: addr(4) })
const P = await place({ p_customer_name: 'Eva Retirada', p_customer_phone: '(41) 98888-5555', p_fulfillment: 'pickup', p_payment_method: 'pix' })
const byNumber = async (n) => must(await owner.from('orders').select('id, status, total').eq('tenant_id', TID).eq('number', n).single(), 'pedido')
const ids = {}
for (const o of [D1, D2, D3, D4, P]) {
  const r = await byNumber(o.number); ids[o.number] = r.id
  if (r.status === 'pending') must(await owner.rpc('update_order_status', { p_order: r.id, p_status: 'confirmed' }), 'confirmar')
}
for (const o of [D1, D2, D3, P]) must(await owner.rpc('update_order_status', { p_order: ids[o.number], p_status: 'ready' }), 'pronto')
must(await owner.rpc('set_order_payment', { p_order: ids[D3.number], p_status: 'paid', p_method: 'pix' }), 'D3 paga')
ok('5 pedidos: 3 entregas prontas, 1 entrega confirmada, 1 retirada pronta',
  (await Promise.all([D1, D2, D3, P].map((o) => byNumber(o.number)))).every((o) => o.status === 'ready') && (await byNumber(D4.number)).status === 'confirmed')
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
  await desk.waitForTimeout(500)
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

// ---------------- Entregas (loja) ----------------
console.log('# Entregas (dono): montar e ordenar a saída')
await desk.goto(`${BASE}/app/${SLUG}/entregas`)
await desk.getByRole('heading', { name: 'Entregas', level: 1 }).waitFor({ timeout: 20000 })
const readyList = desk.getByRole('list', { name: 'Pedidos prontos para sair' })
await readyList.waitFor({ timeout: 20000 })
const rt = flat(await readyList.innerText())
ok('"Prontos para sair": só entregas no estado Pronto (sem a confirmada nem a retirada)',
  [D1, D2, D3].every((o) => rt.includes(`#${o.number}`)) && !rt.includes(`#${D4.number}`) && !rt.includes(`#${P.number}`), rt)
ok('cada pronto mostra o código do talão', rt.includes(code(D2.number)))
const sel = desk.getByLabel('Entregador da saída')
// os entregadores vêm de outra consulta: espera a lista carregar antes de ler as opções
await sel.locator('option', { hasText: 'Entregador Saída QA' }).waitFor({ state: 'attached', timeout: 20000 }).catch(() => {})
const opts = await sel.locator('option').allInnerTexts()
ok('saída só com entregador com login (o sem login fica de fora)', opts.includes('Entregador Saída QA') && !opts.includes('Moto Sem Login QA'), opts.join('|'))
for (const o of [D1, D2, D3]) await readyList.getByLabel(`#${o.number}`).check()
await sel.selectOption({ label: 'Entregador Saída QA' })
await desk.getByRole('button', { name: 'Montar saída com 3 pedidos' }).click()
ok('montar saída: aviso de sucesso', await toast(desk, 'Saída montada para Entregador Saída QA: 3 pedidos'))
const runBox = desk.getByRole('region', { name: 'Saída de Entregador Saída QA' })
await runBox.waitFor({ timeout: 15000 })
const run = must(await owner.from('delivery_runs').select('id, status, courier_id').eq('tenant_id', TID).eq('status', 'open').single(), 'saída')
const pos = async () => (await Promise.all([D1, D2, D3].map((o) => delOf(o.number)))).map((d) => d?.run_id === run.id ? d.run_position : null)
ok('servidor: saída em montagem do entregador com as 3 paradas na ordem escolhida', run.courier_id === C1 && JSON.stringify(await pos()) === '[1,2,3]', JSON.stringify(await pos()))
ok('quadro: "0 de 3 conferidos" e "Em montagem"', flat(await runBox.innerText()).includes('0 de 3 conferidos') && flat(await runBox.innerText()).includes('Em montagem'))
await runBox.getByRole('button', { name: `Descer o pedido #${D1.number}` }).click()
ok('descer a 1ª parada: nova ordem no servidor (2, 1, 3)', JSON.stringify(await until(async () => { const p = await pos(); return p[0] === 2 ? p : null })) === '[2,1,3]')
await runBox.getByRole('button', { name: `Tirar o pedido #${D3.number} da saída` }).click()
ok('tirar da saída: o pedido volta para "Prontos para sair"', await toast(desk, `Pedido #${D3.number} voltou para Prontos para sair`) && (await until(async () => (await delOf(D3.number)) === null ? true : null)) === true)
await readyList.getByLabel(`#${D3.number}`).check()
await desk.getByRole('button', { name: /Adicionar à saída de Entregador Saída QA \(1\)/ }).click()
ok('adicionar à saída existente: volta como 3ª parada', await toast(desk, '1 pedido adicionado à saída') && JSON.stringify(await until(async () => { const p = await pos(); return p[2] === 3 ? p : null })) === '[2,1,3]')
const indiv = flat(await desk.getByRole('heading', { name: 'Pedidos para entrega' }).locator('xpath=ancestor::section[1]').innerText().catch(() => desk.locator('main').innerText()))
ok('lista individual de sempre continua, com o selo "Saída · parada"', indiv.includes('Saída · parada') && indiv.includes(`#${D4.number}`), indiv.slice(0, 300))
await runBox.getByRole('button', { name: 'Imprimir folha da saída' }).click()
await desk.waitForTimeout(400)
const sheet = await frameText(desk)
const lastPrint = (await desk.evaluate(() => window.__prints)).at(-1)
ok('folha da saída enviada à impressão (bobina da loja)', lastPrint?.kind === 'run' && lastPrint?.paper === '80mm', JSON.stringify(lastPrint))
ok('folha: paradas na ordem da loja com código e o que cobrar',
  sheet.includes('SAÍDA DE ENTREGAS') && sheet.indexOf(`1. #${D2.number}`) >= 0 && sheet.indexOf(`1. #${D2.number}`) < sheet.indexOf(`2. #${D1.number}`)
  && sheet.indexOf(`2. #${D1.number}`) < sheet.indexOf(`3. #${D3.number}`) && sheet.includes(code(D1.number)) && sheet.includes('Já pago: não cobrar') && sheet.includes(`levar ${brl(50 - Number((await byNumber(D1.number)).total))}`), sheet)
ok('folha: sem GPS', sheet.includes('sem GPS'))
await desk.screenshot({ path: `${OUT}/01-entregas-saida-montada.png`, fullPage: true })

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
await until(async () => flat(await runBox.innerText()).includes('Na rua'), 20000)
const wa1 = await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D2.number} pelo WhatsApp` }).getAttribute('href')
const wa2 = await runBox.getByRole('link', { name: `Avisar o cliente do pedido #${D1.number} pelo WhatsApp` }).getAttribute('href')
const msg = (h) => decodeURIComponent((h ?? '').split('?text=')[1] ?? '')
ok('wa.me para o número do cliente com DDI', wa1?.startsWith('https://wa.me/5541988882222?text=') && wa2?.startsWith('https://wa.me/5541988881111?text='), `${wa1} ${wa2}`)
ok('mensagem com a posição na rota (1ª = próxima parada)', msg(wa1).includes(`*Pedido #${D2.number}*`) && msg(wa1).includes('Você é a próxima parada do entregador.'), msg(wa1))
ok('2ª parada: "Você é a 2ª parada de 3 da rota", sem horário previsto', msg(wa2).includes('Você é a 2ª parada de 3 da rota.') && !/minuto|km|GPS/i.test(msg(wa2)), msg(wa2))
ok('nenhuma mensagem enviada automaticamente: só links', await runBox.getByRole('link', { name: /Avisar o cliente/ }).count() === 3)
await desk.screenshot({ path: `${OUT}/03-entregas-saida-na-rua.png`, fullPage: true })

// ---------------- Entregador: paradas ----------------
console.log('# Entregador (iPhone): paradas na ordem da loja e encerramento automático')
await phone.reload()
const ent = (n) => phone.getByRole('listitem', { name: `Entrega do pedido #${n}` })
await ent(D2.number).waitFor({ timeout: 20000 })
const order = await phone.getByRole('listitem', { name: /^Entrega do pedido #/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
ok('cards na ordem da saída, a individual por último', JSON.stringify(order) === JSON.stringify([D2, D1, D3, D4].map((o) => `Entrega do pedido #${o.number}`)), JSON.stringify(order))
ok('selo "Parada 1 de 3" na primeira', flat(await ent(D2.number).innerText()).includes('Parada 1 de 3'))
ok('sem botão de GPS: mapa só pelo endereço digitado', (await ent(D2.number).getByRole('link', { name: 'Abrir no mapa' }).getAttribute('href')).includes('query=Rua%20da%20Sa%C3%ADda%2C%202'))
await ent(D2.number).getByRole('button', { name: 'Entregue', exact: true }).click()
await ent(D2.number).waitFor({ state: 'detached', timeout: 15000 })
await ent(D1.number).getByRole('button', { name: 'Não entregue' }).click()
await phone.getByRole('alertdialog').getByRole('button', { name: 'Registrar não entregue' }).click()
await ent(D1.number).waitFor({ state: 'detached', timeout: 15000 })
ok('saída segue na rua enquanto houver parada pendente', must(await owner.from('delivery_runs').select('status').eq('id', run.id).single(), 'saída').status === 'dispatched')
await ent(D3.number).getByRole('button', { name: 'Entregue', exact: true }).click()
await ent(D3.number).waitFor({ state: 'detached', timeout: 15000 })
const closed = await until(async () => { const r = must(await owner.from('delivery_runs').select('status, closed_at').eq('id', run.id).single(), 'saída'); return r.status === 'closed' ? r : null })
ok('última parada concluída: saída encerrada sozinha', closed?.status === 'closed' && !!closed.closed_at)
ok('pedidos: 2 entregues e 1 não entregue (pedido segue com a loja)', (await byNumber(D2.number)).status === 'delivered' && (await byNumber(D3.number)).status === 'delivered'
  && (await delOf(D1.number)).status === 'failed')
ok('individual de fora da saída continua com "Peguei o pedido"', await ent(D4.number).getByRole('button', { name: 'Peguei o pedido' }).isVisible())
ok('sem rolagem lateral', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await phone.screenshot({ path: `${OUT}/04-entregador-paradas.png`, fullPage: true })
await ent(D4.number).getByRole('button', { name: 'Peguei o pedido' }).click()
ok('fluxo individual de sempre: "Peguei o pedido" sem saída', await until(async () => (await byNumber(D4.number)).status === 'out_for_delivery' ? true : null) === true
  || (await delOf(D4.number)).status === 'picked_up')

// ---------------- Isolamento ----------------
console.log('# Isolamento e permissões')
const anonRuns = await anon.from('delivery_runs').select('id').eq('tenant_id', TID)
ok('visitante não lê saídas', !!anonRuns.error || (anonRuns.data ?? []).length === 0)
ok('visitante não confere código', !!(await anon.rpc('courier_check_code', { p_tenant: TID, p_code: code(D1.number) })).error)
ok('visitante não monta saída', !!(await anon.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [ids[D1.number]] })).error)
ok('entregador não monta saída (permissão da loja)', (await cour.rpc('create_delivery_run', { p_tenant: TID, p_courier: C1, p_orders: [ids[D1.number]] })).error?.code === '42501')
ok('entregador só vê as próprias saídas', (must(await cour.from('delivery_runs').select('id, courier_id').eq('tenant_id', TID), 'saídas do entregador')).every((r) => r.courier_id === C1))

ok('sem erros de JavaScript nem diálogos nativos', errors.length === 0, errors.join(' | '))
await pctx.close(); await dctx.close(); await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
