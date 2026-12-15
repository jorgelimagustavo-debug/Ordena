// E2E da impressão de pedidos (comanda) contra o backend REAL, numa loja de QA isolada.
// Uso: QA_OWNER_FILE=/caminho/dono.json QA_OTHER_FILE=/caminho/outra-conta.json BASE_URL=http://localhost:4173 \
//        node scripts/e2e-print.mjs <slug-qa> <pasta-capturas>
// dono.json / outra-conta.json: {email,password} de contas de QA (nunca versionar). A outra conta tem a própria loja de QA
// e serve para provar o isolamento entre lojas.
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
// A caixa de impressão do navegador é substituída por um registro (nada é enviado a impressora real).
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
const other = process.env.QA_OTHER_FILE ? JSON.parse(fs.readFileSync(process.env.QA_OTHER_FILE, 'utf8')) : null

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const TID = mem.tenant_id

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/\u00a0/g, ' ')

console.log('# Preparação da loja de QA (RLS do proprietário)')
ok('loja nova sem preferência salva (usa o padrão)', (must(await owner.from('tenant_print_settings').select('tenant_id').eq('tenant_id', TID), 'preferências')).length === 0)
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 7, payment_methods: ['pix', 'cash'] }).eq('tenant_id', TID).select(), 'configurações')
let prod = (must(await owner.from('products').select('id, name').eq('tenant_id', TID).eq('name', 'Pizza QA Impressão'), 'produto'))[0]
if (!prod) {
  const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Pizzas QA' }).select().single(), 'categoria')
  prod = must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Pizza QA Impressão', price: 0, is_active: true }).select().single(), 'produto')
  const g1 = must(await owner.from('product_addon_groups').insert({ tenant_id: TID, product_id: prod.id, name: 'Tamanho', min_select: 1, max_select: 1, sort_order: 0 }).select().single(), 'grupo')
  must(await owner.from('product_addons').insert([{ tenant_id: TID, group_id: g1.id, name: 'Grande', price: 50, sort_order: 0 }]), 'opção')
  const g2 = must(await owner.from('product_addon_groups').insert({ tenant_id: TID, product_id: prod.id, name: 'Borda', min_select: 0, max_select: 1, sort_order: 1 }).select().single(), 'grupo 2')
  must(await owner.from('product_addons').insert([{ tenant_id: TID, group_id: g2.id, name: 'Catupiry', price: 8, sort_order: 0 }]), 'opção 2')
}
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const sp = sf.products.find((p) => p.name === 'Pizza QA Impressão')
const addon = (g, n) => sp.addon_groups.find((x) => x.name === g).addons.find((a) => a.name === n).id
const RUN = String(Date.now() % 1000).padStart(3, '0')
const place = async (o) => must(await anon.rpc('place_order', { p_slug: SLUG, p_items: [{ product_id: sp.id, quantity: 2, addon_ids: [addon('Tamanho', 'Grande'), addon('Borda', 'Catupiry')], notes: 'sem cebola' }],
  p_zone_id: null, p_coupon_code: null, ...o }), 'pedido')
const o1 = await place({ p_customer_name: 'Cliente QA Entrega', p_customer_phone: `(41) 90000-7${RUN}`, p_fulfillment: 'delivery', p_payment_method: 'cash',
  p_address: { street: 'Rua de Teste', number: '10', complement: 'Casa 2', neighborhood: 'Centro', reference: 'Portão azul' }, p_change_for: 150, p_notes: 'Tocar a campainha' })
const o2 = await place({ p_customer_name: 'Cliente QA Retirada', p_customer_phone: `(41) 90000-8${RUN}`, p_fulfillment: 'pickup', p_payment_method: 'pix',
  p_address: null, p_change_for: null, p_notes: null })
ok('2 pedidos pendentes criados pela vitrine', o1.number > 0 && o2.number === o1.number + 1, [o1.number, o2.number])

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
// substitui a caixa de impressão por um registro, em todas as janelas (inclusive o iframe da comanda)
await ctx.addInitScript(() => {
  window.__prints = []
  window.addEventListener('ordena:print', (e) => window.__prints.push(e.detail))
  window.__printCalls = 0
  window.print = () => {}
  // o iframe da comanda é criado no clique; o espião é instalado nele assim que entra na página
  new MutationObserver(() => {
    const f = document.getElementById('ordena-print-frame')
    if (f?.contentWindow && !f.contentWindow.__spy) { f.contentWindow.__spy = true; f.contentWindow.print = () => { window.__printCalls++ } }
  }).observe(document, { childList: true, subtree: true })
})
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
const prints = () => page.evaluate(() => window.__prints)
const ticket = () => page.evaluate(() => (document.getElementById('ordena-print-frame')?.contentDocument?.body?.innerText ?? '').replace(/[ \t]*\n[ \t]*/g, '\n'))
const flat = (t) => t.replace(/\s+/g, ' ')
const ticketCss = () => page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.querySelector('style')?.textContent ?? '')

console.log('# Login e configurações')
await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: 'Entrar' }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await page.goto(`${BASE}/app/${SLUG}/configuracoes`)
const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Impressão de pedidos' }) })
await card.waitFor({ timeout: 20000 })
const auto = card.getByLabel('Imprimir a comanda automaticamente ao confirmar o pedido')
ok('padrão: automático ligado, bobina 80 mm, 1 via', await auto.isChecked() && (await card.getByLabel('Papel da impressora').inputValue()) === '80mm'
  && (await card.getByLabel('Vias por pedido').inputValue()) === '1')
ok('salvar desativado sem alteração', await card.getByRole('button', { name: 'Salvar impressão' }).isDisabled())
await card.getByRole('button', { name: 'Imprimir página de teste' }).click()
await page.waitForTimeout(300)
ok('página de teste enviada à impressão', (await prints()).at(-1)?.kind === 'test' && (await ticket()).includes('TESTE DE IMPRESSÃO'))
await page.screenshot({ path: `${OUT}/01-configuracoes.png`, fullPage: true })

console.log('# Confirmação imprime automaticamente (80 mm)')
await page.goto(`${BASE}/app/${SLUG}/pedidos`)
await page.getByRole('button', { name: new RegExp(`#${o1.number}\\b`) }).click()
const dlg = page.getByRole('dialog')
ok('aviso de impressão automática no pedido pendente', (await dlg.innerText()).includes('Ao confirmar, a comanda é impressa automaticamente (Bobina térmica 80 mm)'))
ok('botão manual "Imprimir" disponível', await dlg.getByRole('button', { name: 'Imprimir', exact: true }).isVisible())
await page.screenshot({ path: `${OUT}/02-pedido-pendente.png` })
const before = (await prints()).length
await dlg.getByRole('button', { name: 'Confirmar pedido' }).click()
await page.getByText('Comanda enviada para impressão').waitFor({ timeout: 15000 })
await page.waitForFunction((n) => window.__prints.length > n, before)
const p1 = (await prints()).at(-1)
ok('impressão disparada na confirmação', p1?.kind === 'order' && p1.number === o1.number && p1.paper === '80mm' && p1.copies === 1 && !p1.reprint, JSON.stringify(p1))
ok('caixa de impressão do navegador aberta para a comanda', (await page.evaluate(() => window.__printCalls)) >= 1)
const t1 = flat(await ticket())
ok('comanda: número, modalidade e cliente', t1.includes(`PEDIDO #${o1.number}`) && t1.includes('ENTREGA') && t1.includes('Cliente: Cliente QA Entrega') && /Tel: \(41\) 90000-7\d{3}/.test(t1), t1.slice(0, 300))
ok('comanda: endereço e referência', t1.includes('Endereço: Rua de Teste, 10 - Casa 2 - Centro') && t1.includes('Ref.: Portão azul'))
ok('comanda: itens com tamanho, adicional e observação', t1.includes(`2x Pizza QA Impressão`) && t1.includes(brl(116)) && t1.includes('Tamanho: Grande') && t1.includes('Borda: Catupiry') && t1.includes('Obs: sem cebola'), t1)
ok('comanda: observação do pedido, totais, pagamento e troco', t1.includes('OBS. DO PEDIDO: Tocar a campainha') && t1.includes(`Taxa de entrega ${brl(7)}`)
  && t1.includes(`TOTAL ${brl(123)}`) && t1.includes('Pagamento: Dinheiro (a receber)') && t1.includes(`Troco para ${brl(150)} - levar ${brl(27)}`), t1)
ok('comanda: formato 80 mm', (await ticketCss()).includes('size:80mm') && (await ticketCss()).includes('width:72mm'))
ok('pedido confirmado no banco', (must(await owner.from('orders').select('status').eq('tenant_id', TID).eq('number', o1.number).single(), 'pedido')).status === 'confirmed')

console.log('# Reimpressão manual')
await page.getByRole('button', { name: new RegExp(`#${o1.number}\\b`) }).click()
await dlg.getByRole('button', { name: 'Reimprimir' }).waitFor()
ok('pedido já impresso mostra "Reimprimir" e o selo', (await dlg.innerText()).includes('comanda impressa'))
await dlg.getByRole('button', { name: 'Reimprimir' }).click()
await page.waitForFunction(() => window.__prints.at(-1)?.reprint === true)
ok('reimpressão marcada na comanda', (await ticket()).includes('*** REIMPRESSÃO ***') && (await ticket()).includes(`PEDIDO #${o1.number}`))
await page.keyboard.press('Escape')

console.log('# Desligar o automático, 58 mm e 2 vias')
await page.goto(`${BASE}/app/${SLUG}/configuracoes`)
await card.waitFor()
await auto.uncheck()
await card.getByLabel('Papel da impressora').selectOption('58mm')
await card.getByLabel('Vias por pedido').selectOption('2')
await card.getByRole('button', { name: 'Salvar impressão' }).click()
await page.getByText('Preferências de impressão salvas').waitFor({ timeout: 15000 })
const saved = must(await owner.from('tenant_print_settings').select('auto_print_on_confirm, paper, copies').eq('tenant_id', TID).single(), 'preferências salvas')
ok('preferências gravadas por loja', saved.auto_print_on_confirm === false && saved.paper === '58mm' && saved.copies === 2, JSON.stringify(saved))
await page.reload(); await card.waitFor()
ok('preferências mantidas após recarregar', !(await auto.isChecked()) && (await card.getByLabel('Papel da impressora').inputValue()) === '58mm')

await page.goto(`${BASE}/app/${SLUG}/pedidos`)
await page.getByRole('button', { name: new RegExp(`#${o2.number}\\b`) }).click()
ok('aviso de automático desligado', (await dlg.innerText()).includes('Impressão automática desligada'))
const before2 = (await prints()).length
await dlg.getByRole('button', { name: 'Confirmar pedido' }).click()
await page.getByText('Status atualizado').waitFor({ timeout: 15000 })
await page.waitForTimeout(800)
ok('com o automático desligado, confirmar não imprime', (await prints()).length === before2)
await page.getByRole('button', { name: new RegExp(`#${o2.number}\\b`) }).click()
await dlg.getByRole('button', { name: 'Imprimir', exact: true }).click()
await page.waitForFunction((n) => window.__prints.length > n, before2)
const p2 = (await prints()).at(-1); const t2 = flat(await ticket())
ok('impressão manual em 58 mm com 2 vias', p2.paper === '58mm' && p2.copies === 2 && (t2.match(new RegExp(`PEDIDO #${o2.number}`, 'g')) ?? []).length === 2 && (await ticketCss()).includes('size:58mm'), JSON.stringify(p2))
ok('retirada no Pix: sem endereço nem troco', t2.includes('RETIRADA') && !t2.includes('Endereço') && !t2.includes('Troco') && t2.includes('Pagamento: Pix'))
await page.screenshot({ path: `${OUT}/03-pedido-confirmado.png` })
await page.keyboard.press('Escape')

console.log('# A4 e celular')
must(await owner.from('tenant_print_settings').update({ paper: 'a4', copies: 1 }).eq('tenant_id', TID).select(), 'a4')
const mctx = await browser.newContext({ ...devices['iPhone 13'] })
await mctx.addInitScript(() => { window.__prints = []; window.addEventListener('ordena:print', (e) => window.__prints.push(e.detail)); Window.prototype.print = function () {} ; try { window.print = Window.prototype.print } catch { /* */ } })
const m = await mctx.newPage(); m.on('pageerror', (e) => errors.push(e.message))
await m.goto(`${BASE}/entrar`); await m.getByLabel('E-mail').fill(qa.email); await m.getByLabel('Senha').fill(qa.password)
await m.getByRole('button', { name: 'Entrar' }).click(); await m.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await m.goto(`${BASE}/app/${SLUG}/pedidos`)
await m.getByRole('button', { name: new RegExp(`#${o2.number}\\b`) }).click()
const md = m.getByRole('dialog')
await md.getByRole('button', { name: /^(Imprimir|Reimprimir)$/ }).click()
await m.waitForFunction(() => window.__prints.length > 0)
ok('A4 respeitado', (await m.evaluate(() => window.__prints.at(-1).paper)) === 'a4')
const box = await md.getByRole('button', { name: /^(Imprimir|Reimprimir)$/ }).boundingBox()
ok('celular: botão de imprimir visível sem rolagem lateral', box && box.x >= 0 && box.x + box.width <= 390 &&
  (await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0)
await m.screenshot({ path: `${OUT}/04-celular.png` })
await mctx.close()

if (other) {
  console.log('# Isolamento entre lojas (outra conta de QA)')
  const o = client()
  if ((await o.auth.signInWithPassword(other)).error) die('login da outra conta de QA')
  const om = (await o.rpc('get_my_context')).data?.memberships ?? []
  if (om.some((x) => x.tenant_id === TID || x.tenant_id === MORGE)) die('a outra conta não pode ser membro desta loja nem da morge')
  let r = await o.from('tenant_print_settings').select('*').eq('tenant_id', TID)
  ok('outra loja não lê as preferências', !r.error && r.data.length === 0)
  r = await o.from('tenant_print_settings').update({ paper: '80mm' }).eq('tenant_id', TID).select()
  ok('outra loja não altera as preferências', !r.error && r.data.length === 0)
  r = await o.from('tenant_print_settings').upsert({ tenant_id: TID, paper: '80mm' }, { onConflict: 'tenant_id' }).select()
  ok('outra loja não cria/sobrescreve', !!r.error)
  r = await o.from('tenant_print_settings').delete().eq('tenant_id', TID).select()
  ok('ninguém apaga preferências pela API', !!r.error)
  ok('preferência da loja intacta', (must(await owner.from('tenant_print_settings').select('paper').eq('tenant_id', TID).single(), 'p')).paper === 'a4')
}
{
  const r = await anon.from('tenant_print_settings').select('*')
  ok('visitante não lê preferências', !!r.error || r.data.length === 0)
}

ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ pass, fail, orders: [o1.number, o2.number] }))
process.exit(fail ? 1 : 0)
