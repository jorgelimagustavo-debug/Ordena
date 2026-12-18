// E2E do Programa de pontos (CONNECT CRM) contra o backend LOCAL, em lojas de QA isoladas.
// Uso: QA_OWNER_FILE=dono-pro.json QA_MANAGER_FILE=gerente-pro.json QA_BASIC_FILE=dono-basic.json QA_OTHER_FILE=dono-outra.json \
//      BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-loyalty.mjs <slug-pro> <slug-basic> <slug-outra> <pasta-capturas>
// Credenciais em JSON {email,password} fora do repositório (nunca versionar).
// Travas: só lojas qa-*/teste-* marcadas como teste e só Supabase local; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, BASIC, OTHER, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
for (const s of [SLUG, BASIC, OTHER]) if (!s || !/^(qa-|teste-)/.test(s) || s === 'morge') die(`slug fora do escopo de QA: ${s}`)
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.VITE_SUPABASE_URL ?? '')) die('este E2E roda só contra o Supabase local')
const cred = (v) => JSON.parse(fs.readFileSync(process.env[v], 'utf8'))
const OWNER = cred('QA_OWNER_FILE'), MAN = cred('QA_MANAGER_FILE'), BAS = cred('QA_BASIC_FILE'), OTH = cred('QA_OTHER_FILE')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (c, what) => { const x = client(); if ((await x.auth.signInWithPassword(c)).error) die(`login ${what}`); return x }
const owner = await signed(OWNER, 'dono'), other = await signed(OTH, 'outra loja'), basic = await signed(BAS, 'basic'), anon = client()
const tenantOf = async (c, slug) => {
  const m = (await c.rpc('get_my_context')).data?.memberships?.find((x) => x.slug === slug)
  if (!m || !m.is_test || m.tenant_id === MORGE) die(`a loja ${slug} precisa ser de teste e pertencer à conta de QA`)
  return m.tenant_id
}
const TID = await tenantOf(owner, SLUG), BID = await tenantOf(basic, BASIC), OID = await tenantOf(other, OTHER)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')

console.log('# Preparação da loja de QA (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_pickup: true, min_order_value: 0, payment_methods: ['pix', 'cash'] }).eq('tenant_id', TID).select(), 'configurações')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Pontos QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Pontos QA' }).select().single(), 'categoria')
if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Pizza QA Pontos'), 'produto')).length)
  must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Pizza QA Pontos', price: 40, is_active: true }).select(), 'produto')
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const pizza = sf.products.find((p) => p.name === 'Pizza QA Pontos')
const RUN = String(Date.now() % 100000).padStart(5, '0')
const PHONE = `(41) 9${RUN.slice(0, 4)}-7${RUN.slice(1)}`
const place = async (qty, coupon = null) => anon.rpc('place_order', { p_slug: SLUG, p_items: [{ product_id: pizza.id, quantity: qty, addon_ids: [], notes: null }],
  p_zone_id: null, p_coupon_code: coupon, p_customer_name: `Cliente Pontos ${RUN}`, p_customer_phone: PHONE, p_fulfillment: 'pickup', p_payment_method: 'pix',
  p_address: null, p_change_for: null, p_notes: null })
const deliver = async (num) => {
  const id = must(await owner.from('orders').select('id').eq('tenant_id', TID).eq('number', num).single(), 'pedido').id
  for (const s of ['confirmed', 'ready', 'delivered']) must(await owner.rpc('update_order_status', { p_order: id, p_status: s }), `status ${s}`)
  return id
}
// garante o programa desligado no início (o E2E liga pela tela)
must(await owner.rpc('loyalty_save_settings', { p_tenant: TID, p_enabled: false, p_points_per_real: 1, p_min_order_value: 0 }), 'regra inicial')

const browser = await chromium.launch()
const errors = []
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) }) }
async function open(c, viewport = { width: 1280, height: 860 }, extra = {}) {
  const ctx = await browser.newContext({ viewport, ...extra })
  const p = await ctx.newPage(); watch(p)
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(c.email); await p.getByLabel('Senha').fill(c.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  return p
}
const confirm = async (p, label) => { await p.getByRole('alertdialog').or(p.getByRole('dialog').last()).getByRole('button', { name: label }).click() }
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

console.log('# Card "Programa de pontos" (gerente, PRO)')
const page = await open(MAN)
await page.goto(`${BASE}/app/${SLUG}/crm/pontos`)
const card = page.getByTestId('loyalty-program')
await card.waitFor({ timeout: 20000 })
const sw = card.getByRole('switch', { name: 'Ligar programa de pontos' })
ok('card com título, selo do plano e chave desligada', (await page.getByText('Disponível no PRO e MASTER').first().isVisible())
  && (await page.getByText('Programa de pontos', { exact: true }).first().isVisible()) && (await sw.getAttribute('aria-checked')) === 'false')
await sw.click()
await page.getByText('Programa de pontos ligado').waitFor({ timeout: 10000 })
ok('ligar pela chave grava no banco', (await owner.rpc('loyalty_overview', { p_tenant: TID })).data?.settings.enabled === true)
await card.getByTestId('loyalty-rate').fill('1,5'); await card.getByTestId('loyalty-min').fill('30')
ok('regra em uma frase', flat(await card.getByTestId('loyalty-rule').innerText()).includes('rende 1,5 ponto (pedidos a partir de R$ 30,00)'))
await card.getByRole('button', { name: 'Salvar regra' }).click()
await page.getByText('Regra salva').waitFor({ timeout: 10000 })
await page.waitForTimeout(800)
const s1 = (await owner.rpc('loyalty_overview', { p_tenant: TID })).data.settings
ok('taxa e mínimo salvos', Number(s1.points_per_real) === 1.5 && Number(s1.min_order_value) === 30, JSON.stringify(s1))
await card.getByTestId('loyalty-rate').fill('0')
ok('taxa inválida bloqueia o salvar', (await card.getByRole('alert').innerText()).includes('Pontos por R$ 1') && await card.getByRole('button', { name: 'Salvar regra' }).isDisabled())
await card.getByTestId('loyalty-rate').fill('1,5')

console.log('# Prêmios')
const R1 = `R$ 10 de desconto ${RUN}`, R2 = `Refri grátis ${RUN}`
for (const [name, cost, kind, value] of [[R1, '100', 'fixed', '10'], [R2, '50', 'gift', '']]) {
  await page.getByRole('button', { name: 'Novo prêmio' }).click()
  const m = page.getByRole('dialog', { name: 'Novo prêmio' })
  await m.getByLabel('Nome do prêmio').fill(name); await m.getByLabel('Custo em pontos').fill(cost)
  await m.getByLabel('Tipo').selectOption(kind)
  if (value) await m.getByLabel('Valor do desconto (R$)').fill(value)
  await m.getByRole('button', { name: 'Criar prêmio' }).click()
  await m.waitFor({ state: 'detached', timeout: 10000 })
}
const list = flat(await page.getByTestId('loyalty-rewards').innerText())
ok('prêmios listados com custo e benefício', list.includes(R1) && list.includes('R$ 10,00 de desconto') && list.includes('100 pontos') && list.includes(R2) && list.includes('Brinde no balcão'), list.slice(0, 300))
await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: 12000 }).catch(() => {})
await page.screenshot({ path: `${OUT}/01-pontos.png`, fullPage: true })

console.log('# Pedido entregue rende pontos uma vez')
const o1 = must(await place(2), 'pedido 1')
const o1id = await deliver(o1.number)
const cust = must(await owner.from('orders').select('customer_id').eq('id', o1id).single(), 'cliente').customer_id
let L = must(await owner.rpc('loyalty_customer', { p_customer: cust }), 'saldo')
ok('R$ 80 × 1,5 = 120 pontos', L.balance === 120 && L.entries.filter((e) => e.kind === 'earn').length === 1, L.balance)
const again = await owner.rpc('update_order_status', { p_order: o1id, p_status: 'delivered' })
L = must(await owner.rpc('loyalty_customer', { p_customer: cust }), 'saldo')
ok('repetir a entrega não credita de novo', !!again.error && L.balance === 120 && L.entries.length === 1)
const o2 = must(await place(1), 'pedido 2')
await deliver(o2.number)
L = must(await owner.rpc('loyalty_customer', { p_customer: cust }), 'saldo')
ok('R$ 40 (acima do mínimo de R$ 30) rende 60', L.balance === 180, L.balance)

console.log('# Perfil do cliente: saldo, extrato e resgate por cupom')
await page.goto(`${BASE}/app/${SLUG}/crm/clientes/${cust}`)
const prof = page.getByTestId('loyalty-profile')
await prof.waitFor({ timeout: 20000 })
ok('saldo no perfil', flat(await prof.getByTestId('loyalty-balance').innerText()) === '180 pontos', await prof.getByTestId('loyalty-balance').innerText())
const ent = flat(await prof.getByTestId('loyalty-entries').innerText())
ok('extrato com pedido e pontos', ent.includes(`Pedido #${o1.number}`) && ent.includes('+120') && ent.includes('+60'), ent.slice(0, 200))
await page.getByTestId('loyalty-redeem-open').click()
const rm = page.getByRole('dialog', { name: 'Resgatar prêmio' })
await rm.locator('li').filter({ hasText: R1 }).getByRole('button', { name: 'Resgatar' }).click()
await confirm(page, 'Confirmar resgate')
const res = page.getByTestId('loyalty-redeem-result')
await res.waitFor({ timeout: 10000 })
const code = (await res.getByTestId('loyalty-coupon-code').innerText()).trim()
ok('cupom PTS- gerado e saldo atualizado', /^PTS-[0-9A-F]{8}$/.test(code) && flat(await res.innerText()).includes('Saldo atual: 80 pontos'), code)
ok('botão para enviar o cupom pelo WhatsApp', await res.getByRole('link', { name: /Enviar cupom pelo WhatsApp/ }).or(res.getByRole('button', { name: /Enviar cupom pelo WhatsApp/ })).count() > 0)
await page.waitForTimeout(600)
await page.screenshot({ path: `${OUT}/02-resgate.png` })
await page.getByRole('dialog', { name: 'Resgate concluído' }).getByRole('button', { name: 'Fechar' }).last().click()
const cp = must(await owner.from('coupons').select('max_uses, used_count, discount_type, discount_value, is_active').eq('tenant_id', TID).eq('code', code).single(), 'cupom')
ok('cupom de uso único com o desconto do prêmio', cp.max_uses === 1 && cp.used_count === 0 && cp.discount_type === 'fixed' && Number(cp.discount_value) === 10 && cp.is_active)
await page.getByTestId('loyalty-redeem-open').click()
const short = await page.getByRole('dialog', { name: 'Resgatar prêmio' }).locator('li').filter({ hasText: R1 }).getByRole('button').first()
ok('sem saldo suficiente o prêmio fica bloqueado', (await short.innerText()).includes('Saldo insuficiente') && await short.isDisabled())
await page.keyboard.press('Escape')

console.log('# Cupom PTS- no checkout')
const o3 = await place(1, code)
const d3 = o3.error ? null : must(await owner.from('orders').select('discount, coupon_code').eq('tenant_id', TID).eq('number', o3.data.number).single(), 'pedido 3')
ok('cupom aplicado no pedido da vitrine', !!d3 && Number(d3.discount) === 10 && d3.coupon_code === code, o3.error?.message ?? JSON.stringify(d3))
const o4 = await place(1, code)
ok('cupom não vale duas vezes', !!o4.error, o4.error?.message)
await page.reload(); await prof.waitFor({ timeout: 20000 })
ok('extrato mostra o cupom como usado', flat(await prof.getByTestId('loyalty-entries').innerText()).includes('cupom usado'))
ok('resgate com cupom usado não pode ser desfeito', !(await prof.getByRole('button', { name: /Desfazer resgate/ }).count()))

console.log('# Ajuste, brinde no balcão e desfazer resgate')
await page.getByRole('button', { name: 'Ajustar', exact: true }).click()
const am = page.getByRole('dialog', { name: 'Ajustar pontos' })
await am.getByLabel('Pontos').fill('-500')
ok('ajuste não deixa o saldo negativo', flat(await am.innerText()).includes('O saldo não pode ficar negativo') && await am.getByRole('button', { name: 'Registrar ajuste' }).isDisabled())
await am.getByLabel('Pontos').fill('40'); await am.getByLabel('Motivo').fill('Cortesia QA')
await am.getByRole('button', { name: 'Registrar ajuste' }).click()
await am.waitFor({ state: 'detached', timeout: 10000 })
await page.waitForFunction(() => document.querySelector('[data-testid="loyalty-balance"]')?.textContent?.includes('120'), null, { timeout: 10000 }).catch(() => {})
ok('ajuste com motivo no extrato', flat(await prof.getByTestId('loyalty-balance').innerText()) === '120 pontos' && flat(await prof.getByTestId('loyalty-entries').innerText()).includes('Cortesia QA'))
await page.getByTestId('loyalty-redeem-open').click()
await page.getByRole('dialog', { name: 'Resgatar prêmio' }).locator('li').filter({ hasText: R2 }).getByRole('button', { name: 'Resgatar' }).click()
await confirm(page, 'Confirmar resgate')
await res.waitFor({ timeout: 10000 })
ok('brinde: sem cupom, orientação de entregar no balcão', flat(await res.innerText()).includes('Entregue o brinde ao cliente no balcão') && !(await res.getByTestId('loyalty-coupon-code').count()))
await page.getByRole('dialog', { name: 'Resgate concluído' }).getByRole('button', { name: 'Fechar' }).last().click()
await page.waitForFunction(() => document.querySelector('[data-testid="loyalty-balance"]')?.textContent?.includes('70'), null, { timeout: 10000 }).catch(() => {})
await prof.getByRole('button', { name: new RegExp(`Desfazer resgate ${R2}`) }).click()
await confirm(page, 'Desfazer resgate')
await page.waitForFunction(() => document.querySelector('[data-testid="loyalty-balance"]')?.textContent?.includes('120'), null, { timeout: 10000 }).catch(() => {})
ok('desfazer o brinde devolve os pontos', flat(await prof.getByTestId('loyalty-balance').innerText()) === '120 pontos' && flat(await prof.getByTestId('loyalty-entries').innerText()).includes('Resgate desfeito'))
await page.screenshot({ path: `${OUT}/03-perfil.png`, fullPage: true })

console.log('# Configurações da loja')
await page.goto(`${BASE}/app/${SLUG}/configuracoes`)
const sc = page.getByTestId('loyalty-settings-card')
await sc.waitFor({ timeout: 20000 })
ok('card em Configurações com a regra e o atalho', flat(await sc.innerText()).includes('rende 1,5 ponto') && await sc.getByRole('link', { name: 'Abrir programa de pontos' }).isVisible()
  && (await sc.getByRole('switch').getAttribute('aria-checked')) === 'true')

console.log('# Isolamento entre lojas e plano BASIC')
ok('outra loja não lê os lançamentos', (await other.from('loyalty_ledger').select('id')).data?.length === 0 && (await other.from('loyalty_rewards').select('id')).data?.length === 0)
ok('outra loja não lê o saldo do cliente', !!(await other.rpc('loyalty_customer', { p_customer: cust })).error)
ok('outra loja não resgata', !!(await other.rpc('loyalty_redeem', { p_customer: cust, p_reward: L.rewards?.[0]?.id ?? cust })).error)
ok('outra loja não muda a regra', !!(await other.rpc('loyalty_save_settings', { p_tenant: TID, p_enabled: false, p_points_per_real: 1, p_min_order_value: 0 })).error)
ok('BASIC: banco recusa ligar o programa', !!(await basic.rpc('loyalty_save_settings', { p_tenant: BID, p_enabled: true, p_points_per_real: 1, p_min_order_value: 0 })).error)
ok('ninguém grava direto no livro-razão', !!(await owner.from('loyalty_ledger').insert({ tenant_id: TID, customer_id: cust, kind: 'adjust', points: 999 })).error)
void OID
const pb = await open(BAS)
await pb.goto(`${BASE}/app/${BASIC}/configuracoes`)
const bc = pb.getByTestId('loyalty-settings-card')
await bc.waitFor({ timeout: 20000 })
ok('BASIC: selo do plano, chave bloqueada e convite de upgrade', flat(await bc.innerText()).includes('PRO e MASTER') && await bc.getByRole('switch').isDisabled()
  && await bc.getByRole('link', { name: 'Ver planos e fazer upgrade' }).isVisible())
await bc.screenshot({ path: `${OUT}/04-basic.png` })
await pb.goto(`${BASE}/app/${BASIC}/crm/pontos`)
await pb.getByText(/não está disponível/).first().waitFor({ timeout: 20000 })
ok('BASIC: seção de pontos bloqueada no CRM', !(await pb.getByTestId('loyalty-program').count()))
await pb.context().close()

console.log('# Celular')
const pm = await open(MAN, { width: 390, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
await pm.goto(`${BASE}/app/${SLUG}/crm/pontos`)
await pm.getByTestId('loyalty-program').waitFor({ timeout: 20000 })
ok('pontos no celular sem rolagem lateral', (await overflow(pm)) <= 1, await overflow(pm))
await pm.screenshot({ path: `${OUT}/05-celular-pontos.png`, fullPage: true })
await pm.goto(`${BASE}/app/${SLUG}/crm/clientes/${cust}`)
await pm.getByTestId('loyalty-profile').waitFor({ timeout: 20000 })
ok('perfil no celular sem rolagem lateral', (await overflow(pm)) <= 1, await overflow(pm))
await pm.getByTestId('loyalty-profile').screenshot({ path: `${OUT}/06-celular-perfil.png` })
await pm.context().close()

ok('sem erros no console', !errors.length, errors.slice(0, 5))
await browser.close()
// encerra os pedidos abertos desta execução (só nesta loja de QA)
for (const o of must(await owner.from('orders').select('id').eq('tenant_id', TID).in('status', ['pending', 'confirmed', 'preparing', 'ready']), 'abertos'))
  await owner.rpc('update_order_status', { p_order: o.id, p_status: 'cancelled', p_note: 'limpeza do E2E de pontos' })
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ pass, fail }))
process.exit(fail ? 1 : 0)
