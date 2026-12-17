// E2E no celular do gerenciamento do cardápio (etapa 6): edição em massa (desativar/ativar, destacar, mover,
// ajustar preço com prévia), reordenação de categorias e produtos, grupo pronto de tamanhos e validação de adicionais.
// Uso: QA_OWNER_FILE=/caminho/qa-owner.json BASE_URL=http://localhost:4173 node scripts/e2e-menu.mjs <slug-qa> <pasta-capturas>
// qa-owner.json: {email,password} de uma conta qa.*@ordena.test SEM loja (nunca versionar).
// Travas: só e-mail qa.*@ordena.test, só slug "qa-…", recusa a morge; tudo com a conta de QA (RLS normal).
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { createClient } = require('@supabase/supabase-js')
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright')

const [SLUG, OUT] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!/^qa\.[a-z0-9.-]+@ordena\.test$/.test(qa.email)) die('só contas qa.*@ordena.test')
if (!/^qa-[a-z0-9-]{3,40}$/.test(SLUG ?? '') || SLUG === 'morge') die('slug precisa começar com qa-')
fs.mkdirSync(OUT, { recursive: true })

const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const anonSb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
must(await sb.auth.signInWithPassword(qa), 'login')
{ const { data } = await sb.rpc('get_my_context'); if ((data?.memberships ?? []).some((m) => m.slug === SLUG)) die('a loja já existe para esta conta') }
{ const { data } = await sb.rpc('check_slug_available', { p_slug: SLUG }); if (!data) die('slug indisponível') }

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`  ${c ? '✔' : '✘'} ${n}${c ? '' : ' → ' + String(d).slice(0, 400)}`) }

console.log('# Preparação (conta de QA, RLS normal): loja, categorias, produtos, publicação e um pedido')
const tid = must(await sb.rpc('create_tenant', { p_name: 'QA Cardápio (teste)', p_slug: SLUG, p_whatsapp: '41900000000', p_segment: 'pizzaria' }), 'criar loja')
must(await sb.from('tenant_settings').update({ accepts_pickup: true, payment_methods: ['pix'], is_open_override: true }).eq('tenant_id', tid).select('tenant_id'), 'configurar')
const cats = must(await sb.from('categories').insert(['Pizzas', 'Bebidas', 'Doces'].map((name, i) => ({ tenant_id: tid, name, sort_order: (i + 1) * 10 }))).select('id,name'), 'categorias')
const cid = Object.fromEntries(cats.map((c) => [c.name, c.id]))
const seed = [['Pizzas', 'Calabresa', 40], ['Pizzas', 'Margherita', 45.5], ['Pizzas', 'Portuguesa', 47.9], ['Bebidas', 'Refrigerante', 6], ['Bebidas', 'Suco', 9.99]]
const prods = must(await sb.from('products').insert(seed.map(([c, name, price], i) => ({ tenant_id: tid, category_id: cid[c], name, price, sort_order: (i + 1) * 10 }))).select('id,name'), 'produtos')
const pid = Object.fromEntries(prods.map((p) => [p.name, p.id]))
must(await sb.rpc('publish_storefront', { p_tenant: tid }), 'publicar')
const order = must(await anonSb.rpc('place_order', { p_slug: SLUG, p_customer_name: 'Cliente QA', p_customer_phone: '41900000001', p_fulfillment: 'pickup',
  p_payment_method: 'pix', p_items: [{ product_id: pid.Calabresa, quantity: 2 }] }), 'pedido')
const orderSnap = async () => JSON.stringify(must(await sb.from('order_items').select('*').eq('order_id', order.order_id).order('id'), 'itens'))
  + JSON.stringify(must(await sb.from('orders').select('total,subtotal,status').eq('id', order.order_id).single(), 'pedido'))
const orderBefore = await orderSnap()
ok('loja de QA publicada com 5 produtos e 1 pedido antigo (R$ 80,00)', !!order.order_id)
const prod = async (name) => must(await sb.from('products').select('*').eq('id', pid[name]).single(), 'produto')
const storefront = async () => must(await anonSb.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')

const errs = []
const b = await chromium.launch()
const ctx = await b.newContext({ ...devices['iPhone 13'] })
const page = await ctx.newPage()
page.on('pageerror', (e) => errs.push(e.message))
const dialogs = []
page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss() })
const shot = (n, full = false) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: full })
const toolbar = () => page.getByRole('toolbar', { name: 'Ações em massa' })
const check = (name) => page.getByLabel(`Selecionar ${name}`, { exact: true }).check()
const waitServer = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await page.waitForTimeout(300) } return false }

console.log('# Tela do cardápio no celular')
await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: /Entrar/ }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await page.goto(`${BASE}/app/${SLUG}/cardapio`)
await page.getByLabel('Selecionar Calabresa', { exact: true }).waitFor({ timeout: 20000 })
ok('sem rolagem horizontal no celular', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), await page.evaluate(() => document.documentElement.scrollWidth))
ok('sem campo "Ordem" numérico; setas de ordem acessíveis', await page.getByRole('button', { name: 'Mover Portuguesa para cima' }).isVisible()
  && await page.getByRole('button', { name: 'Mover Calabresa para cima' }).isDisabled())
await shot('01-cardapio')

console.log('# Desativar em massa (em vez de excluir) e reativar')
await check('Calabresa'); await check('Suco')
ok('barra mostra "2 selecionado(s)"', await toolbar().getByText('2 selecionado(s)').isVisible())
ok('as 6 ações da barra cabem na tela (sem rolagem lateral)', await toolbar().getByRole('button').evaluateAll((bs) => bs.filter((b) => b.textContent.trim() !== 'Limpar seleção')
  .every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth })))
await shot('02-selecao')
await toolbar().getByRole('button', { name: 'Desativar', exact: true }).click()
await page.getByText('2 produto(s) desativado(s).').waitFor({ timeout: 15000 })
ok('servidor: os 2 desativados, nenhum excluído', !(await prod('Calabresa')).is_active && !(await prod('Suco')).is_active
  && must(await sb.from('products').select('id', { count: 'exact' }).eq('tenant_id', tid), 'contar').length === 5)
ok('selos "inativo" na lista e seleção limpa', await page.locator('li', { hasText: 'Calabresa' }).getByText('inativo').isVisible() && !(await toolbar().isVisible()))
{ const sf = await storefront(); ok('loja pública sem os desativados', sf.products.length === 3 && !sf.products.some((p) => ['Calabresa', 'Suco'].includes(p.name))) }
ok('pedido antigo intacto', (await orderSnap()) === orderBefore)
{ const r = await anonSb.rpc('place_order', { p_slug: SLUG, p_customer_name: 'Cliente QA', p_customer_phone: '41900000002', p_fulfillment: 'pickup', p_payment_method: 'pix', p_items: [{ product_id: pid.Calabresa, quantity: 1 }] })
  ok('produto desativado não entra em pedido novo', !!r.error, JSON.stringify(r.data)) }
await check('Calabresa'); await check('Suco')
await toolbar().getByRole('button', { name: 'Ativar', exact: true }).click()
await page.getByText('2 produto(s) ativado(s).').waitFor({ timeout: 15000 })
ok('aviso de sucesso no topo da tela', await page.getByText('2 produto(s) ativado(s).').evaluate((el) => el.getBoundingClientRect().top < window.innerHeight / 3))
ok('reativados', (await prod('Calabresa')).is_active && (await prod('Suco')).is_active)

console.log('# Ajustar preço com prévia do servidor')
await page.getByLabel('Selecionar todos de Pizzas', { exact: true }).check()
ok('"selecionar todos" marca as 3 pizzas', await toolbar().getByText('3 selecionado(s)').isVisible())
await toolbar().getByRole('button', { name: 'Ajustar preço…' }).click()
const dlg = page.getByRole('dialog')
await dlg.getByLabel('Ajuste').selectOption('up_percent')
await dlg.getByLabel('Percentual').fill('10')
ok('aplicar fica desativado antes da prévia', await dlg.getByRole('button', { name: 'Aplicar novos preços' }).isDisabled())
await dlg.getByRole('button', { name: 'Ver prévia' }).click()
await dlg.getByRole('cell', { name: 'Portuguesa' }).waitFor({ timeout: 15000 })
const prevText = (await dlg.locator('tbody').innerText()).replace(/\s+/g, ' ')
ok('prévia: 44,00 / 50,05 / 52,69', /Calabresa R\$\s?40,00 R\$\s?44,00/.test(prevText) && /Margherita R\$\s?45,50 R\$\s?50,05/.test(prevText) && /Portuguesa R\$\s?47,90 R\$\s?52,69/.test(prevText), prevText)
ok('prévia não grava', (await prod('Calabresa')).price === 40)
await shot('03-previa-preco')
await dlg.getByLabel('Percentual').fill('12')
ok('mudar o valor exige nova prévia', await dlg.getByRole('button', { name: 'Aplicar novos preços' }).isDisabled())
await dlg.getByLabel('Percentual').fill('10')
await dlg.getByRole('button', { name: 'Ver prévia' }).click()
await dlg.getByRole('cell', { name: 'Portuguesa' }).waitFor({ timeout: 15000 })
await dlg.getByRole('button', { name: 'Aplicar novos preços' }).click()
await page.getByText('3 produto(s) com preço atualizado.').waitFor({ timeout: 15000 })
ok('servidor: preços iguais à prévia', (await prod('Calabresa')).price === 44 && (await prod('Margherita')).price === 50.05 && (await prod('Portuguesa')).price === 52.69)
ok('pedido antigo mantém o preço da época', (await orderSnap()) === orderBefore)
{ const q = must(await anonSb.rpc('quote_order', { p_slug: SLUG, p_items: [{ product_id: pid.Calabresa, quantity: 1 }], p_fulfillment: 'pickup', p_zone_id: null, p_coupon_code: null }), 'cotação')
  ok('pedido novo cotado com o preço novo (R$ 44,00)', Number(q.subtotal) === 44, JSON.stringify(q)) }
await check('Refrigerante')
await toolbar().getByRole('button', { name: 'Ajustar preço…' }).click()
await dlg.getByLabel('Ajuste').selectOption('minus')
await dlg.getByRole('textbox', { name: 'Valor (R$)' }).fill('7')
await dlg.getByRole('button', { name: 'Ver prévia' }).click()
await page.getByText('O ajuste deixaria algum preço negativo').waitFor({ timeout: 15000 })
ok('desconto maior que o preço é recusado pelo servidor', (await prod('Refrigerante')).price === 6)
await dlg.getByRole('button', { name: /Fechar/ }).click().catch(() => page.keyboard.press('Escape'))
await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})

console.log('# Mover de categoria e destacar')
if (!(await toolbar().isVisible())) await check('Refrigerante')
await check('Suco')
await toolbar().getByRole('button', { name: 'Mover…' }).click()
await dlg.getByLabel('Para a categoria').selectOption({ label: 'Doces' })
await dlg.getByRole('button', { name: 'Mover', exact: true }).click()
await page.getByText('2 produto(s) movido(s).').waitFor({ timeout: 15000 })
ok('servidor: bebidas em Doces', (await prod('Refrigerante')).category_id === cid.Doces && (await prod('Suco')).category_id === cid.Doces)
await check('Margherita')
await toolbar().getByRole('button', { name: 'Destacar', exact: true }).click()
await page.getByText('1 produto(s) destacado(s).').waitFor({ timeout: 15000 })
ok('servidor: Margherita em destaque', (await prod('Margherita')).is_featured)

console.log('# Reordenar categorias e produtos')
await page.getByRole('button', { name: 'Mover Portuguesa para cima' }).click()
await waitServer(async () => (await prod('Portuguesa')).sort_order < (await prod('Margherita')).sort_order)
await page.getByRole('button', { name: 'Mover Portuguesa para cima' }).click()
ok('servidor: Portuguesa, Calabresa, Margherita', await waitServer(async () => {
  const r = must(await sb.from('products').select('name').eq('category_id', cid.Pizzas).order('sort_order'), 'ordem'); return r.map((x) => x.name).join(',') === 'Portuguesa,Calabresa,Margherita' }))
await page.getByRole('button', { name: 'Mover categoria Doces para cima' }).click()
await waitServer(async () => { const r = must(await sb.from('categories').select('name').eq('tenant_id', tid).order('sort_order'), 'ordem'); return r[1].name === 'Doces' })
await page.getByRole('button', { name: 'Mover categoria Doces para cima' }).click()
ok('servidor: categorias Doces, Pizzas, Bebidas', await waitServer(async () => {
  const r = must(await sb.from('categories').select('name').eq('tenant_id', tid).order('sort_order'), 'ordem'); return r.map((x) => x.name).join(',') === 'Doces,Pizzas,Bebidas' }))
await page.reload()
await page.getByLabel('Selecionar Calabresa', { exact: true }).waitFor({ timeout: 20000 })
const pizzaOrder = await page.locator('li', { has: page.getByLabel(/^Selecionar (Portuguesa|Calabresa|Margherita)$/) }).evaluateAll((els) => els.map((e) => e.querySelector('p')?.textContent))
ok('depois de recarregar a página, a ordem continua', pizzaOrder.join(',') === 'Portuguesa,Calabresa,Margherita', pizzaOrder.join(','))
{ const sf = await storefront()
  ok('loja pública: categorias na nova ordem (vazias somem)', sf.categories.map((c) => c.name).join(',') === 'Doces,Pizzas', sf.categories.map((c) => c.name).join(','))
  ok('loja pública: pizzas na nova ordem, destaque primeiro', sf.products.filter((p) => p.category_id === cid.Pizzas).map((p) => p.name).join(',') === 'Margherita,Portuguesa,Calabresa') }
// alças medidas antes do print de página inteira: no Chromium ele desfaz a emulação de toque (pointer: coarse) do iPhone
{ const hs = page.getByRole('button', { name: /^Arrastar .* para mudar a ordem$/ })
  const sizes = await hs.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  ok('alças de arraste com 44 px de altura no toque (regra dos botões) e papel "item arrastável"', sizes.length >= 3 && sizes.every((h) => h >= 44)
    && await page.getByRole('button', { name: 'Arrastar Margherita para mudar a ordem' }).getAttribute('aria-roledescription') === 'item arrastável', sizes.join(',')) }
await shot('04-reordenado', true)

console.log('# Arrastar (dnd kit): toque, teclado e rolagem')
{
  const order = async () => must(await sb.from('products').select('name').eq('category_id', cid.Pizzas).order('sort_order'), 'ordem').map((x) => x.name).join(',')
  const handle = (n) => page.getByRole('button', { name: `Arrastar ${n} para mudar a ordem` })
  const row = (n) => page.locator('li', { has: page.getByLabel(`Selecionar ${n}`, { exact: true }) })
  // toque de verdade (eventos de toque do Chromium): segura na alça da Margherita e leva até a Portuguesa
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  await row('Portuguesa').scrollIntoViewIfNeeded()
  const h = await handle('Margherita').boundingBox(); const t = await row('Portuguesa').boundingBox()
  const [x0, y0, y1] = [h.x + h.width / 2, h.y + h.height / 2, t.y + t.height / 2]
  await touch('touchStart', x0, y0)
  for (let i = 1; i <= 12; i++) { await touch('touchMove', x0, y0 + (y1 - y0) * i / 12); await page.waitForTimeout(16) }
  await page.waitForTimeout(150); await touch('touchEnd', x0, y1)
  ok('toque na alça: Margherita vai para o topo (servidor)', await waitServer(async () => (await order()) === 'Margherita,Portuguesa,Calabresa'), await order())
  // deslizar o dedo fora da alça rola a tela e não arrasta
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200)
  const nameBox = await row('Calabresa').locator('p').first().boundingBox()
  const before = await page.evaluate(() => window.scrollY)
  await touch('touchStart', nameBox.x + 20, nameBox.y + 5)
  for (let i = 1; i <= 8; i++) { await touch('touchMove', nameBox.x + 20, nameBox.y + 5 - i * 25); await page.waitForTimeout(16) }
  await touch('touchEnd', nameBox.x + 20, nameBox.y - 195); await page.waitForTimeout(500)
  const after = await page.evaluate(() => window.scrollY)
  ok('deslizar sobre o produto rola a tela (sem arrastar)', after > before && (await order()) === 'Margherita,Portuguesa,Calabresa', `${before} → ${after} · ${await order()}`)
  // teclado: Espaço pega, ↑ move, Espaço solta; Esc cancela
  await handle('Calabresa').focus(); await page.keyboard.press('Space'); await page.waitForTimeout(150)
  await page.keyboard.press('ArrowUp'); await page.waitForTimeout(250); await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  ok('teclado: Esc cancela sem gravar', (await order()) === 'Margherita,Portuguesa,Calabresa')
  await handle('Calabresa').focus(); await page.keyboard.press('Space'); await page.waitForTimeout(150)
  await page.keyboard.press('ArrowUp'); await page.waitForTimeout(250); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(250); await page.keyboard.press('Space')
  ok('teclado: Calabresa para o topo (servidor)', await waitServer(async () => (await order()) === 'Calabresa,Margherita,Portuguesa'), await order())
  ok('anúncio em português ao soltar', (await page.locator('[role="status"][aria-live]').allInnerTexts()).join(' ').includes('Calabresa ficou na posição 1 de 3'))
  ok('a ordem aparece na tela', (await row('Calabresa').evaluate((li) => [...li.parentElement.children].indexOf(li))) === 0)
  await shot('04b-arrastado', true)
}

console.log('# Tamanhos (grupo pronto) e validação de adicionais')
await page.getByRole('button', { name: 'Editar Calabresa' }).click()
await dlg.getByRole('button', { name: 'Tamanhos' }).click()
ok('grupo "Tamanho" com 3 opções e escolha obrigatória de 1', await dlg.getByRole('textbox', { name: 'Grupo', exact: true }).first().inputValue() === 'Tamanho'
  && (await dlg.getByLabel('Nome do adicional').count()) === 3 && await dlg.getByLabel('Mín.').first().inputValue() === '1')
ok('botão Tamanhos não duplica o grupo', await dlg.getByRole('button', { name: 'Tamanhos' }).isDisabled())
await dlg.getByLabel('Preço do adicional').nth(2).fill('10')
await shot('05-tamanhos')
await dlg.getByRole('button', { name: 'Salvar' }).click()
await page.getByText('Produto salvo').waitFor({ timeout: 15000 })
{ const g = must(await sb.from('product_addon_groups').select('name,min_select,max_select,product_addons(name,price)').eq('product_id', pid.Calabresa), 'grupos')
  ok('servidor: grupo Tamanho salvo (P/M/G, Grande + R$ 10,00)', g.length === 1 && g[0].min_select === 1 && g[0].max_select === 1
    && g[0].product_addons.map((a) => `${a.name}:${Number(a.price)}`).sort().join(',') === 'Grande:10,Médio:0,Pequeno:0', JSON.stringify(g)) }
{ const q = await anonSb.rpc('quote_order', { p_slug: SLUG, p_items: [{ product_id: pid.Calabresa, quantity: 1 }], p_fulfillment: 'pickup', p_zone_id: null, p_coupon_code: null })
  ok('loja exige escolher o tamanho', !!q.error, JSON.stringify(q.data)) }
await page.getByRole('button', { name: 'Editar Margherita' }).click()
await dlg.getByRole('button', { name: 'Grupo', exact: true }).click()
await dlg.getByRole('textbox', { name: 'Grupo', exact: true }).last().fill('Borda')
await dlg.getByRole('spinbutton', { name: 'Mín.', exact: true }).last().fill('2')
await dlg.getByLabel('Nome do adicional').last().fill('Catupiry')
await dlg.getByRole('button', { name: 'Salvar' }).click()
ok('grupo obrigatório com menos opções que o mínimo é barrado na tela', await dlg.getByRole('alert').filter({ hasText: 'mínimo (2)' }).isVisible())
ok('e nada foi salvo', must(await sb.from('product_addon_groups').select('id').eq('product_id', pid.Margherita), 'grupos').length === 0)
await page.keyboard.press('Escape')
await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})

console.log('# Excluir continua individual e sugere desativar')
if (await page.getByRole('dialog').isVisible()) await page.getByRole('dialog').getByRole('button').first().click()
await page.getByRole('button', { name: 'Excluir Suco' }).click()
// confirmação própria (alertdialog) no lugar do window.confirm; o teste cancela
const conf = page.getByRole('alertdialog')
await conf.waitFor({ timeout: 5000 }).catch(() => {})
const confText = await conf.innerText().catch(() => '')
ok('confirmação de exclusão sugere "Desativar" (cancelada no teste)', confText.includes('Desativar') && dialogs.length === 0, confText + ' | nativos: ' + dialogs.join(' | '))
ok('foco inicial em "Cancelar" (ação destrutiva)', await conf.getByRole('button', { name: 'Cancelar' }).evaluate((el) => el === document.activeElement).catch(() => false))
await conf.getByRole('button', { name: 'Cancelar' }).click()
await conf.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
ok('produto não foi excluído', must(await sb.from('products').select('id').eq('id', pid.Suco), 'produto').length === 1)
ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
await b.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
