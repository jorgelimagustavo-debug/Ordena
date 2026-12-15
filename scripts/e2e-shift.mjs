// E2E do Resumo do dia / fechamento de turno contra o backend REAL, numa loja de QA isolada.
// Uso: QA_OWNER_FILE=/caminho/dono.json QA_OTHER_FILE=/caminho/outra.json BASE_URL=http://localhost:4173 \
//        node scripts/e2e-shift.mjs <slug-qa> <pasta-capturas>
// dono.json / outra.json: {email,password} de contas de QA (nunca versionar). A loja precisa estar SEM pedidos hoje
// (loja de QA nova), para os valores esperados serem exatos.
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
// A caixa de impressão do navegador é substituída por um registro (nada é enviado a impressora real).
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
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const TZ = (must(await owner.from('tenants').select('timezone').eq('id', TID).single(), 'fuso')).timezone
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const hhmm = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())

console.log('# Preparação da loja de QA (RLS do proprietário)')
const dash0 = must(await owner.rpc('dashboard_summary', { p_tenant: TID }), 'dashboard')
if (Number(dash0.today_orders) !== 0) die('a loja de QA já tem pedidos hoje; use uma loja nova')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_delivery: true, accepts_pickup: true, min_order_value: 0,
  default_delivery_fee: 7, payment_methods: ['pix', 'cash', 'credit_card'] }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.from('tenant_print_settings').upsert({ tenant_id: TID, auto_print_on_confirm: true, paper: '80mm', copies: 1 }, { onConflict: 'tenant_id' }).select(), 'impressão')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Resumo QA' }).select().single(), 'categoria')
must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Refri QA Resumo', price: 6, is_active: true }).select(), 'produto')
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const pid = sf.products.find((p) => p.name === 'Refri QA Resumo').id
const RUN = String(Date.now() % 1000).padStart(3, '0')
let seq = 0
const place = async (qty, o) => must(await anon.rpc('place_order', { p_slug: SLUG, p_items: [{ product_id: pid, quantity: qty, addon_ids: [], notes: null }],
  p_zone_id: null, p_coupon_code: null, p_customer_name: `Cliente QA ${o.name}`, p_customer_phone: `(41) 90000-${++seq}${RUN}`,
  p_fulfillment: o.ful ?? 'pickup', p_payment_method: o.pay, p_change_for: o.change ?? null, p_notes: null,
  p_address: o.ful === 'delivery' ? { street: 'Rua de Teste', number: '1', neighborhood: 'Centro' } : null }), 'pedido')
const st = async (o, ...steps) => { for (const s of steps) must(await owner.rpc('update_order_status', { p_order: o.order_id, p_status: s, p_note: s === 'cancelled' ? 'Cliente desistiu' : null }), `status ${s}`) }
const payo = async (o, s) => must(await owner.rpc('set_order_payment', { p_order: o.order_id, p_status: s }), `pagamento ${s}`)
const A = await place(2, { name: 'Entrega', ful: 'delivery', pay: 'cash', change: 50 })   // 12 + 7 = 19, troco 31
const B = await place(3, { name: 'Pix Concluido', pay: 'pix' })                            // 18 concluído sem pagamento
const C = await place(1, { name: 'Pix Pago', pay: 'pix' })                                 // 6 pago, em andamento
const D = await place(1, { name: 'Cancelado', pay: 'cash' })                               // 6 cancelado
const E = await place(2, { name: 'Cartao Estorno', pay: 'credit_card' })                   // 12 estornado
const F = await place(1, { name: 'Pendente', pay: 'pix' })                                 // 6 aguardando
await st(A, 'confirmed', 'ready', 'out_for_delivery', 'delivered'); await payo(A, 'paid')
await st(B, 'confirmed', 'ready', 'delivered')
await st(C, 'confirmed'); await payo(C, 'paid')
await st(D, 'cancelled')
await st(E, 'confirmed', 'ready', 'delivered'); await payo(E, 'paid'); await payo(E, 'refunded')
ok('6 pedidos de QA em situações diferentes', [A, B, C, D, E, F].every((x) => x.number > 0) && Number(A.total) === 19, [A.total])

console.log('# Mesma regra do servidor')
const dash = must(await owner.rpc('dashboard_summary', { p_tenant: TID }), 'dashboard')
const rep = must(await owner.rpc('report_sales', { p_tenant: TID, p_from: today, p_to: today }), 'relatório')
ok('servidor: 5 pedidos válidos, R$ 61 em vendas, 1 cancelado', Number(dash.today_orders) === 5 && Number(dash.today_sales) === 61 && Number(rep.sales) === 61 && Number(rep.cancelled) === 1,
  JSON.stringify({ d: [dash.today_orders, dash.today_sales], r: [rep.sales, rep.cancelled] }))

const browser = await chromium.launch()
const spy = () => {
  window.__prints = []
  window.addEventListener('ordena:print', (e) => window.__prints.push(e.detail))
  window.print = () => {}
  new MutationObserver(() => {
    const f = document.getElementById('ordena-print-frame')
    if (f?.contentWindow && !f.contentWindow.__spy) { f.contentWindow.__spy = true; f.contentWindow.print = () => {} }
  }).observe(document, { childList: true, subtree: true })
}
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await ctx.addInitScript(spy)
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
async function login(p) {
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(qa.email); await p.getByLabel('Senha').fill(qa.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
}
const main = async (p = page) => flat(await p.locator('main').innerText())
const kpi = (label, p = page) => p.getByLabel('Números do período').locator('div').filter({ has: p.getByText(label, { exact: true }) })
const payRow = (label) => page.getByRole('table', { name: 'Pagamentos por forma' }).getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
const cells = async (loc) => flat(await loc.innerText()).trim()

console.log('# Acesso pelo painel')
await login(page)
await page.goto(`${BASE}/app/${SLUG}`)
await page.getByRole('link', { name: 'Resumo do dia e fechamento' }).click()
await page.getByRole('heading', { name: 'Resumo do dia' }).waitFor({ timeout: 20000 })
ok('atalho no Início e item no menu', page.url().endsWith(`/app/${SLUG}/resumo`) && await page.getByRole('navigation', { name: 'Menu do estabelecimento' }).getByRole('link', { name: 'Resumo do dia' }).isVisible())
await page.getByLabel('Números do período').waitFor({ timeout: 20000 })

console.log('# Números do dia')
const dd = today.split('-').reverse().join('/')
ok('período: hoje, dia inteiro, no fuso da loja', (await main()).includes(`${dd} (dia inteiro)`) && (await main()).includes(TZ))
ok('vendas e pedidos válidos', flat(await kpi('Vendas').innerText()).includes(brl(61)) && flat(await kpi('Vendas').innerText()).includes('5 pedidos válidos'), await kpi('Vendas').innerText())
ok('ticket médio', flat(await kpi('Ticket médio').innerText()).includes(brl(12.2)))
ok('pago e a receber', flat(await kpi('Pago').innerText()).includes(brl(25)) && flat(await kpi('Pago').innerText()).includes(`a receber ${brl(24)}`), await kpi('Pago').innerText())
ok('cancelados à parte', flat(await kpi('Cancelados').innerText()).includes(brl(6)) && flat(await kpi('Cancelados').innerText()).includes('1'))

console.log('# Pagamentos e caixa')
ok('Pix: 3 pedidos, R$ 30, pago R$ 6, a receber R$ 24', (await cells(payRow('Pix'))) === `Pix 3 ${brl(30)} ${brl(6)} ${brl(24)} ${brl(0)}`, await cells(payRow('Pix')))
ok('Dinheiro: pago R$ 19', (await cells(payRow('Dinheiro'))) === `Dinheiro 1 ${brl(19)} ${brl(19)} ${brl(0)} ${brl(0)}`, await cells(payRow('Dinheiro')))
ok('Cartão estornado em coluna própria', (await cells(payRow('Cartão de crédito'))) === `Cartão de crédito 1 ${brl(12)} ${brl(0)} ${brl(0)} ${brl(12)}`, await cells(payRow('Cartão de crédito')))
ok('linha de total fecha com as vendas', (await cells(payRow('Total'))) === `Total 5 ${brl(61)} ${brl(25)} ${brl(24)} ${brl(12)}`, await cells(payRow('Total')))
const m1 = await main()
ok('caixa: dinheiro pago e troco levado', m1.includes(`Dinheiro pago (caixa) ${brl(19)}`) && m1.includes(`Troco levado em entregas ${brl(31)}`), m1)
ok('modalidade com taxas de entrega', m1.includes(`Entrega · 1 pedido taxas de entrega ${brl(7)} ${brl(19)}`) && m1.includes(`Retirada · 4 pedidos ${brl(42)}`), m1)
ok('pendências antes de fechar', m1.includes(`2 pedidos ainda em andamento: #${C.number}, #${F.number}`) && m1.includes(`1 pedido concluído sem pagamento confirmado: #${B.number}`), m1)
ok('cancelado com motivo', m1.includes(`#${D.number} Cliente QA Cancelado Motivo: Cliente desistiu`), m1)
await page.screenshot({ path: `${OUT}/01-resumo.png`, fullPage: true })

console.log('# Fechamento impresso (mesma camada das comandas)')
await page.getByRole('button', { name: 'Imprimir fechamento' }).click()
await page.getByText('Fechamento enviado para a impressora').waitFor({ timeout: 10000 })
const pr = await page.evaluate(() => window.__prints.at(-1))
const tk = flat(await page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.body?.innerText ?? ''))
const css = await page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.querySelector('style')?.textContent ?? '')
ok('impressão do tipo fechamento em 80 mm', pr?.kind === 'shift' && pr.paper === '80mm' && css.includes('size:80mm'), JSON.stringify(pr))
ok('comprovante com vendas, pagamentos e caixa', tk.includes('FECHAMENTO') && tk.includes(`Vendas ${brl(61)}`) && tk.includes(`Pix (3) ${brl(30)}`) && tk.includes(`Dinheiro pago (caixa) ${brl(19)}`), tk)
ok('comprovante com pendências e cancelados', tk.includes(`Em andamento: #${C.number}, #${F.number}`) && tk.includes(`Concluídos sem pagamento: #${B.number} (Pix)`) && tk.includes(`#${D.number} ${brl(6)} - Cliente desistiu`), tk)

console.log('# Atualiza sozinho durante o turno')
await payo(B, 'paid')
await page.waitForFunction((v) => document.querySelector('[aria-label="Números do período"]')?.textContent?.replace(/\s/g, ' ').includes(v), brl(43), { timeout: 15000 }).catch(() => {})
const m2 = await main()
ok('pagamento confirmado em Pedidos reflete no resumo', flat(await kpi('Pago').innerText()).includes(brl(43)) && !m2.includes('concluído sem pagamento'), await kpi('Pago').innerText())

console.log('# Outros períodos')
await page.getByRole('button', { name: 'Ontem' }).click()
await page.getByText('Nenhum pedido neste período').waitFor({ timeout: 15000 })
ok('ontem vazio (loja nova)', true)
await page.getByRole('button', { name: 'Hoje' }).click()
await page.getByLabel('Números do período').waitFor({ timeout: 15000 })
await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Turno' }).click()
await page.getByLabel('Início do turno').fill('18:00'); await page.getByLabel('Fim do turno').fill('02:00')
await page.waitForTimeout(300)
ok('turno que vira a noite explicado', (await main()).includes(`${dd}, turno 18:00–02:00 (até o dia seguinte)`) && (await main()).includes('termina no dia seguinte'))
if (hhmm >= '00:02' && hhmm < '23:58') {
  await page.getByLabel('Início do turno').fill('00:00'); await page.getByLabel('Fim do turno').fill('00:01')
  await page.getByText('Nenhum pedido neste período').waitFor({ timeout: 15000 })
  ok('turno fora do horário dos pedidos fica vazio', true)
  await page.getByLabel('Fim do turno').fill('23:59')
  await page.getByLabel('Números do período').waitFor({ timeout: 15000 })
  ok('turno que cobre os pedidos soma o mesmo', flat(await kpi('Vendas').innerText()).includes(brl(61)))
} else console.log('  (horário perto da meia-noite: verificação de turno vazio pulada)')
await page.reload(); await page.getByRole('heading', { name: 'Resumo do dia' }).waitFor()
await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Turno' }).click()
ok('horário do turno lembrado neste aparelho', (await page.getByLabel('Início do turno').inputValue()) === '00:00' || (await page.getByLabel('Início do turno').inputValue()) === '18:00')

console.log('# Celular')
const mctx = await browser.newContext({ ...devices['iPhone 13'] })
await mctx.addInitScript(spy)
const m = await mctx.newPage(); m.on('pageerror', (e) => errors.push(e.message))
await login(m)
await m.goto(`${BASE}/app/${SLUG}/resumo`)
await m.getByLabel('Números do período').waitFor({ timeout: 20000 })
ok('sem rolagem lateral', (await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0)
const b1 = await kpi('Vendas', m).boundingBox(); const b2 = await kpi('Ticket médio', m).boundingBox()
ok('números em duas colunas', b1 && b2 && Math.abs(b1.y - b2.y) < 2 && b2.x > b1.x, JSON.stringify([b1, b2]))
const pb = await m.getByRole('button', { name: 'Imprimir fechamento' }).boundingBox()
ok('botão de imprimir visível', pb && pb.x >= 0 && pb.x + pb.width <= 390)
const ml = flat(await m.getByRole('list', { name: 'Pagamentos por forma (lista)' }).innerText())
ok('pagamentos em lista legível no celular', ml.includes(`Pix (3) ${brl(30)} pago ${brl(24)} · a receber ${brl(6)}`) && ml.includes(`estornado ${brl(12)}`), ml)
await m.screenshot({ path: `${OUT}/02-celular.png`, fullPage: true })
await mctx.close()

if (other) {
  console.log('# Isolamento entre lojas')
  const o = client()
  if ((await o.auth.signInWithPassword(other)).error) die('login da outra conta de QA')
  const om = (await o.rpc('get_my_context')).data?.memberships ?? []
  if (om.some((x) => x.tenant_id === TID || x.tenant_id === MORGE)) die('a outra conta não pode ser membro desta loja nem da morge')
  const r = await o.from('orders').select('id').eq('tenant_id', TID)
  ok('outra loja não lê os pedidos do resumo', !r.error && r.data.length === 0)
  const r2 = await o.rpc('dashboard_summary', { p_tenant: TID })
  ok('outra loja não lê o resumo do servidor', !!r2.error)
}
ok('sem erros de JavaScript no navegador', errors.length === 0, errors.join(' | '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ pass, fail }))
process.exit(fail ? 1 : 0)
