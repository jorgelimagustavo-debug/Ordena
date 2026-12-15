// E2E da fila de pedidos do painel (cartões, ações rápidas, impressão, tempo real e celular) contra o backend REAL,
// numa loja de QA isolada.
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://localhost:4173 node scripts/e2e-orders.mjs <slug-qa> <pasta-capturas>
// dono.json: {email,password} de uma conta de QA (nunca versionar).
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

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const TID = mem.tenant_id

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const status = async (n) => (must(await owner.from('orders').select('status').eq('tenant_id', TID).eq('number', n).single(), 'pedido')).status

console.log('# Preparação da loja de QA (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 7, payment_methods: ['pix', 'cash'], estimated_minutes: 40 }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.from('tenant_print_settings').upsert({ tenant_id: TID, auto_print_on_confirm: true, paper: '80mm', copies: 1 }, { onConflict: 'tenant_id' }).select(), 'impressão')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Fila QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Fila QA' }).select().single(), 'categoria')
let pizza = (must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Pizza QA Fila'), 'produto'))[0]
if (!pizza) {
  pizza = must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Pizza QA Fila', price: 0, is_active: true }).select().single(), 'produto')
  const g1 = must(await owner.from('product_addon_groups').insert({ tenant_id: TID, product_id: pizza.id, name: 'Tamanho', min_select: 1, max_select: 1, sort_order: 0 }).select().single(), 'grupo')
  must(await owner.from('product_addons').insert([{ tenant_id: TID, group_id: g1.id, name: 'Grande', price: 50, sort_order: 0 }]), 'opção')
  const g2 = must(await owner.from('product_addon_groups').insert({ tenant_id: TID, product_id: pizza.id, name: 'Borda', min_select: 0, max_select: 1, sort_order: 1 }).select().single(), 'grupo 2')
  must(await owner.from('product_addons').insert([{ tenant_id: TID, group_id: g2.id, name: 'Catupiry', price: 8, sort_order: 0 }]), 'opção 2')
}
if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Refri QA'), 'refri')).length)
  must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Refri QA', price: 6, is_active: true }).select(), 'refri')
// reexecução: encerra pedidos em aberto de execuções anteriores (só nesta loja de QA)
for (const o of must(await owner.from('orders').select('id').eq('tenant_id', TID).in('status', ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery']), 'abertos'))
  must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'cancelled', p_note: 'limpeza do E2E' }), 'cancelar anterior')
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const sp = sf.products.find((p) => p.name === 'Pizza QA Fila'); const rf = sf.products.find((p) => p.name === 'Refri QA')
const addon = (g, n) => sp.addon_groups.find((x) => x.name === g).addons.find((a) => a.name === n).id
const RUN = String(Date.now() % 1000).padStart(3, '0')
const pizzaLine = { product_id: sp.id, quantity: 2, addon_ids: [addon('Tamanho', 'Grande'), addon('Borda', 'Catupiry')], notes: 'sem cebola' }
const place = async (o, items = [pizzaLine]) => must(await anon.rpc('place_order', { p_slug: SLUG, p_items: items, p_zone_id: null, p_coupon_code: null, ...o }), 'pedido')
const pickup = (name, tel) => ({ p_customer_name: name, p_customer_phone: tel, p_fulfillment: 'pickup', p_payment_method: 'pix', p_address: null, p_change_for: null, p_notes: null })
const A = await place({ p_customer_name: 'Cliente QA Fila Entrega', p_customer_phone: `(41) 90000-6${RUN}`, p_fulfillment: 'delivery', p_payment_method: 'cash',
  p_address: { street: 'Rua de Teste', number: '10', complement: 'Casa 2', neighborhood: 'Centro', reference: 'Portão azul' }, p_change_for: 150, p_notes: 'Tocar a campainha' },
  [pizzaLine, { product_id: rf.id, quantity: 1, addon_ids: [], notes: null }])
const B = await place(pickup('Cliente QA Fila Retirada', `(41) 90000-5${RUN}`), [{ product_id: rf.id, quantity: 3, addon_ids: [], notes: null }])
ok('2 pedidos pendentes criados pela vitrine', A.number > 0 && B.number === A.number + 1, [A.number, B.number])

const browser = await chromium.launch()
const spy = () => {
  window.__prints = []; window.__beeps = 0
  window.addEventListener('ordena:print', (e) => window.__prints.push(e.detail))
  window.addEventListener('ordena:alert-sound', () => { window.__beeps++ })
  window.print = () => {}
  new MutationObserver(() => {
    const f = document.getElementById('ordena-print-frame')
    if (f?.contentWindow && !f.contentWindow.__spy) { f.contentWindow.__spy = true; f.contentWindow.print = () => {} }
  }).observe(document, { childList: true, subtree: true })
}
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
await ctx.addInitScript(spy)
const page = await ctx.newPage()
const errors = []
const rpcCalls = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('request', (r) => { if (r.url().includes('/rpc/update_order_status')) rpcCalls.push(r.postData()) })
const prints = () => page.evaluate(() => window.__prints)
const beeps = () => page.evaluate(() => window.__beeps)
const banner = (p) => p.getByRole('status').filter({ hasText: 'ainda não abert' })
const cardOf = (p, n) => p.locator('li').filter({ has: p.getByRole('button', { name: new RegExp(`#${n}\\b`) }) })
const section = (p, label) => p.getByRole('region', { name: label, exact: true })

async function login(p) {
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(qa.email); await p.getByLabel('Senha').fill(qa.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
}

console.log('# Leitura rápida dos cartões')
await login(page)
await page.goto(`${BASE}/app/${SLUG}/pedidos`)
await cardOf(page, A.number).waitFor({ timeout: 20000 })
await page.waitForFunction(() => document.title === '(2) Novos pedidos · ORDENA', null, { timeout: 10000 }).catch(() => {})
ok('aba do navegador conta os pedidos novos ainda não abertos', (await page.title()) === '(2) Novos pedidos · ORDENA', await page.title())
ok('aviso de pedidos novos no topo da fila', (await banner(page).innerText()).includes('2 pedidos novos ainda não abertos'), await banner(page).innerText().catch(() => ''))
ok('cartões marcados como "novo"', flat(await cardOf(page, A.number).innerText()).includes('novo') && flat(await cardOf(page, B.number).innerText()).includes('novo'))
ok('tempo estimado configurado (40 min): pedidos recentes não aparecem atrasados', !(await page.locator('main').innerText()).includes('atrasado'))
const b0 = await beeps()
await page.waitForFunction((n) => window.__beeps > n, b0, { timeout: 25000 }).catch(() => {})
ok('aviso sonoro repete enquanto há pedido novo sem abrir', (await beeps()) > b0 && b0 >= 1, [b0, await beeps()])
ok('cabeçalho destaca quantos aguardam confirmação', (await page.locator('main').innerText()).includes('2 pedidos aguardando confirmação'))
const cA = flat(await cardOf(page, A.number).innerText())
ok('cartão: número, tempo, modalidade e bairro', cA.includes(`#${A.number}`) && /agora|há \d+ min/.test(cA) && cA.includes('Entrega · Centro'), cA)
ok('cartão: total, cliente e resumo dos itens', cA.includes(brl(129)) && cA.includes('Cliente QA Fila Entrega') && cA.includes('2x Pizza QA Fila, 1x Refri QA'), cA)
ok('cartão: pagamento, troco a levar e observação', cA.includes('a receber') && cA.includes('Dinheiro') && cA.includes(`levar troco ${brl(21)}`) && cA.includes('obs.'), cA)
const cB = flat(await cardOf(page, B.number).innerText())
ok('cartão de retirada no Pix: sem troco nem observação', cB.includes('Retirada') && cB.includes('Pix') && cB.includes('3x Refri QA') && !cB.includes('troco') && !cB.includes('obs.'), cB)
ok('ambos na coluna "Aguardando confirmação"', (await section(page, 'Aguardando confirmação').locator('li').count()) === 2)
await page.screenshot({ path: `${OUT}/01-fila.png` })

console.log('# Confirmar pelo cartão imprime a comanda')
const before = (await prints()).length
await cardOf(page, A.number).getByRole('button', { name: 'Confirmar', exact: true }).click()
await page.getByText('Pedido confirmado. Comanda enviada para impressão.').waitFor({ timeout: 15000 })
const p1 = (await prints()).at(-1)
ok('confirmação rápida dispara a impressão automática', (await prints()).length === before + 1 && p1.number === A.number && !p1.reprint, JSON.stringify(p1))
ok('pedido confirmado no banco', (await status(A.number)) === 'confirmed')
await section(page, 'Confirmado').getByRole('button', { name: new RegExp(`#${A.number}\\b`) }).waitFor({ timeout: 10000 })
const cA2 = flat(await cardOf(page, A.number).innerText())
ok('cartão vai para "Confirmado" com selo "impressa" e próxima ação', cA2.includes('impressa') && cA2.includes('Iniciar preparo'), cA2)
await page.waitForFunction(() => document.title === '(1) Novo pedido · ORDENA', null, { timeout: 10000 }).catch(() => {})
ok('contagem da aba atualiza (confirmado sai da contagem)', (await page.title()) === '(1) Novo pedido · ORDENA', await page.title())

console.log('# Abrir o pedido novo encerra o alerta')
await page.getByRole('button', { name: new RegExp(`#${B.number}\\b`) }).click()
await page.getByRole('dialog').waitFor()
await page.keyboard.press('Escape')
await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 })
await page.waitForFunction(() => document.title === '(1) Pedidos · ORDENA', null, { timeout: 5000 }).catch(() => {})
ok('aba volta a contar só os que aguardam confirmação', (await page.title()) === '(1) Pedidos · ORDENA', await page.title())
ok('aviso some e o cartão perde o selo "novo"', !(await banner(page).count()) && !flat(await cardOf(page, B.number).innerText()).includes('novo'))
const b1 = await beeps()
await page.waitForTimeout(22000)
ok('aviso sonoro para depois de aberto', (await beeps()) === b1, [b1, await beeps()])
await page.reload(); await cardOf(page, B.number).waitFor({ timeout: 20000 })
ok('visto continua visto ao recarregar a página', (await page.title()) === '(1) Pedidos · ORDENA' && !(await banner(page).count()), await page.title())

console.log('# Clique duplo não duplica a ação')
rpcCalls.length = 0
await cardOf(page, A.number).getByRole('button', { name: 'Iniciar preparo' }).dblclick()
await page.getByText('Status atualizado').first().waitFor({ timeout: 15000 })
await page.waitForTimeout(1200)
ok('apenas 1 chamada ao servidor no clique duplo', rpcCalls.length === 1, rpcCalls.length)
ok('sem erro de transição', !(await page.locator('body').innerText()).includes('Transição de status inválida'))
ok('pedido em preparo', (await status(A.number)) === 'preparing')

console.log('# Reimprimir pelo cartão')
await section(page, 'Em preparo').getByRole('button', { name: new RegExp(`#${A.number}\\b`) }).waitFor({ timeout: 10000 })
await cardOf(page, A.number).getByRole('button', { name: 'Reimprimir comanda' }).click()
await page.getByText(`Comanda #${A.number} reenviada para a impressora`).waitFor({ timeout: 10000 })
ok('reimpressão pelo cartão com aviso', (await prints()).at(-1)?.reprint === true)

console.log('# Detalhes do pedido')
await page.getByRole('button', { name: new RegExp(`#${A.number}\\b`) }).click()
const dlg = page.getByRole('dialog')
const d = flat(await dlg.innerText())
ok('janela: blocos Cliente, Recebimento e Pagamento', ['CLIENTE', 'RECEBIMENTO', 'PAGAMENTO'].every((x) => d.toUpperCase().includes(x)) && d.includes('Cliente QA Fila Entrega') && /\(41\) 90000-6\d{3}/.test(d), d.slice(0, 500))
ok('janela: endereço completo e referência', d.includes('Rua de Teste, 10 - Casa 2 - Centro') && d.includes('Ref.: Portão azul'))
ok('janela: troco a levar e observação em destaque', d.includes(`Troco para ${brl(150)} · levar ${brl(21)}`) && d.includes('Observação do pedido: Tocar a campainha') && d.includes('Obs.: sem cebola'), d)
ok('janela: hora do pedido e impressão registrada', d.includes('Feito às') && /comanda impressa às \d{2}:\d{2}/.test(d), d)
ok('contratos: Reimprimir e Marcar pronto', await dlg.getByRole('button', { name: 'Reimprimir', exact: true }).isVisible() && await dlg.getByRole('button', { name: 'Marcar pronto' }).isVisible())
await page.screenshot({ path: `${OUT}/02-detalhes.png` })
await dlg.getByRole('button', { name: 'Marcar pronto' }).click()
await page.getByText('Status atualizado').first().waitFor({ timeout: 15000 })
await dlg.waitFor({ state: 'detached', timeout: 10000 })

console.log('# Entrega: pronto → saiu → entregue; retirada: conclui direto')
await section(page, 'Pronto').getByRole('button', { name: new RegExp(`#${A.number}\\b`) }).waitFor({ timeout: 10000 })
ok('entrega pronta oferece "Saiu p/ entrega" (sem concluir direto)', await cardOf(page, A.number).getByRole('button', { name: 'Saiu p/ entrega' }).isVisible()
  && !(await cardOf(page, A.number).getByRole('button', { name: 'Concluir' }).count()))
await cardOf(page, A.number).getByRole('button', { name: 'Saiu p/ entrega' }).click()
await section(page, 'Saiu para entrega').getByRole('button', { name: new RegExp(`#${A.number}\\b`) }).waitFor({ timeout: 10000 })
await cardOf(page, A.number).getByRole('button', { name: 'Entregue' }).click()
await cardOf(page, A.number).waitFor({ state: 'detached', timeout: 10000 })
ok('pedido de entrega concluído', (await status(A.number)) === 'delivered')
for (const [label, sec] of [['Confirmar', 'Confirmado'], ['Iniciar preparo', 'Em preparo'], ['Marcar pronto', 'Pronto']]) {
  await cardOf(page, B.number).getByRole('button', { name: label, exact: true }).click()
  await section(page, sec).getByRole('button', { name: new RegExp(`#${B.number}\\b`) }).waitFor({ timeout: 15000 })
}
ok('retirada pronta conclui direto', await cardOf(page, B.number).getByRole('button', { name: 'Concluir' }).isVisible())
await cardOf(page, B.number).getByRole('button', { name: 'Concluir' }).click()
await page.getByText('Nenhum pedido aqui').waitFor({ timeout: 10000 })
ok('fila vazia com orientação', (await page.locator('main').innerText()).includes('Pedidos feitos na sua loja aparecem automaticamente'))
await page.getByRole('button', { name: 'Finalizados' }).click()
await cardOf(page, A.number).waitFor({ timeout: 10000 })
ok('finalizados mostram situação final', flat(await cardOf(page, B.number).innerText()).includes('Concluído') && !(await cardOf(page, B.number).getByRole('button', { name: 'Confirmar' }).count()))
await page.getByRole('button', { name: 'Em andamento' }).click()

console.log('# Pedido novo chega sozinho (tempo real)')
await page.getByText('Nenhum pedido aqui').waitFor({ timeout: 10000 })
const C = await place(pickup('Cliente QA Fila Novo', `(41) 90000-4${RUN}`))
await cardOf(page, C.number).waitFor({ timeout: 20000 })
ok('novo pedido aparece sem recarregar', await section(page, 'Aguardando confirmação').getByRole('button', { name: new RegExp(`#${C.number}\\b`) }).isVisible())
await page.waitForFunction(() => document.title === '(1) Novo pedido · ORDENA', null, { timeout: 10000 }).catch(() => {})
ok('aba do navegador avisa o novo pedido', (await page.title()) === '(1) Novo pedido · ORDENA', await page.title())
ok('aviso de pedido novo aparece sozinho', (await banner(page).innerText()).includes('1 pedido novo ainda não aberto'))
const b2 = await beeps()
await page.waitForFunction((n) => window.__beeps > n, b2, { timeout: 25000 }).catch(() => {})
ok('novo pedido toca o aviso', (await beeps()) > b2, [b2, await beeps()])
await page.screenshot({ path: `${OUT}/05-pedido-novo.png` })
await banner(page).getByRole('button', { name: 'Marcar como vistos' }).click()
ok('"Marcar como vistos" encerra o aviso', !(await banner(page).count()) && (await page.title()) === '(1) Pedidos · ORDENA', await page.title())

console.log('# Atrasado pelo tempo estimado da loja')
must(await owner.from('tenant_settings').update({ estimated_minutes: 1 }).eq('tenant_id', TID).select(), 'estimativa de teste')
await page.reload(); await cardOf(page, C.number).waitFor({ timeout: 20000 })
await page.waitForFunction((n) => [...document.querySelectorAll('li')].some((li) => li.innerText.includes(`#${n}`) && /atrasado \d+ min/.test(li.innerText)), C.number, { timeout: 100000 }).catch(() => {})
const cC = flat(await cardOf(page, C.number).innerText())
ok('pedido acima do tempo estimado aparece "atrasado N min"', /atrasado \d+ min/.test(cC), cC)
ok('cabeçalho conta os atrasados', /1 atrasado\b/.test(await page.locator('main').innerText()))
await page.getByRole('button', { name: new RegExp(`#${C.number}\\b`) }).click()
const dC = flat(await page.getByRole('dialog').innerText())
ok('janela mostra o horário previsto pela estimativa da loja', /Previsto até \d{2}:\d{2} \(tempo estimado de 1 min da loja\)/.test(dC) && /atrasado \d+ min/.test(dC), dC.slice(0, 300))
await page.screenshot({ path: `${OUT}/06-atrasado.png` })
await page.keyboard.press('Escape')
must(await owner.from('tenant_settings').update({ estimated_minutes: 40 }).eq('tenant_id', TID).select(), 'estimativa original')

console.log('# Celular')
const D = await place(pickup('Cliente QA Fila Celular', `(41) 90000-3${RUN}`))
must(await owner.rpc('update_order_status', { p_order: D.order_id ?? D.id, p_status: 'confirmed', p_note: null }), 'confirmar D')
const mctx = await browser.newContext({ ...devices['iPhone 13'] })
await mctx.addInitScript(spy)
const m = await mctx.newPage(); m.on('pageerror', (e) => errors.push(e.message))
await login(m)
await m.goto(`${BASE}/app/${SLUG}/pedidos`)
await cardOf(m, D.number).waitFor({ timeout: 20000 })
const nav = m.getByRole('navigation', { name: 'Etapas da fila' })
ok('atalhos das etapas com contagem', (flat(await nav.innerText())).includes('Aguardando confirmação 1') && flat(await nav.innerText()).includes('Confirmado 1'), await nav.innerText())
ok('sem rolagem lateral', (await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0)
const qb = await cardOf(m, C.number).getByRole('button', { name: 'Confirmar', exact: true }).boundingBox()
ok('ação rápida com área de toque confortável', qb && qb.height >= 32 && qb.x + qb.width <= 390, JSON.stringify(qb))
await m.screenshot({ path: `${OUT}/03-celular.png` })
const y0 = await m.evaluate(() => window.scrollY)
await nav.getByRole('button', { name: /Confirmado/ }).click()
await m.waitForTimeout(1200)
const pos = await section(m, 'Confirmado').evaluate((el) => ({ top: el.getBoundingClientRect().top, vh: window.innerHeight, y: window.scrollY }))
ok('atalho leva à etapa', pos.y > y0 && pos.top >= 0 && pos.top < pos.vh - 120, JSON.stringify(pos))
await m.getByRole('button', { name: new RegExp(`#${D.number}\\b`) }).click()
const md = m.getByRole('dialog')
const fb = await md.getByRole('button', { name: 'Iniciar preparo' }).boundingBox()
ok('celular: ação principal da janela visível e larga', fb && fb.width >= 150 && fb.x + fb.width <= 390, JSON.stringify(fb))
await m.screenshot({ path: `${OUT}/04-celular-detalhes.png` })
await mctx.close()

ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ pass, fail, orders: [A.number, B.number, C.number, D.number] }))
process.exit(fail ? 1 : 0)
