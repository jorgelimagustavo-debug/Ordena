// E2E do "Som de novo pedido" (toque, repetição, Testar som, migração da preferência antiga e não-duplicação),
// contra o backend LOCAL, numa loja de QA isolada.
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://127.0.0.1:3000 ENV_FILE=/caminho/local.env node scripts/e2e-sound.mjs <slug-qa> <pasta-capturas>
// dono.json: {email,password} de uma conta de QA (nunca versionar).
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge (id e slug) é recusada antes de qualquer ação.
// O som é observado pelo evento 'ordena:alert-sound' ({ played, tone, test? }); nenhum áudio real é necessário.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.VITE_SUPABASE_URL ?? '')) die('este E2E roda só contra o Supabase local')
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log('# Preparação da loja de QA (RLS do proprietário)')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_pickup: true, min_order_value: 0, payment_methods: ['pix', 'cash'] }).eq('tenant_id', TID).select(), 'configurações')
must(await owner.from('tenant_print_settings').upsert({ tenant_id: TID, auto_print_on_confirm: false, paper: '80mm', copies: 1 }, { onConflict: 'tenant_id' }).select(), 'impressão')
let cat = (must(await owner.from('categories').select('id').eq('tenant_id', TID).eq('name', 'Som QA'), 'categoria'))[0]
if (!cat) cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'Som QA' }).select().single(), 'categoria')
if (!(must(await owner.from('products').select('id').eq('tenant_id', TID).eq('name', 'Item QA Som'), 'produto')).length)
  must(await owner.from('products').insert({ tenant_id: TID, category_id: cat.id, name: 'Item QA Som', price: 10, is_active: true }).select(), 'produto')
const cancelOpen = async () => {
  for (const o of must(await owner.from('orders').select('id').eq('tenant_id', TID).in('status', ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery']), 'abertos'))
    must(await owner.rpc('update_order_status', { p_order: o.id, p_status: 'cancelled', p_note: 'limpeza do E2E de som' }), 'cancelar')
}
await cancelOpen()
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
const item = sf.products.find((p) => p.name === 'Item QA Som')
const RUN = String(Date.now() % 1000).padStart(3, '0')
let seq = 0
const place = async () => must(await anon.rpc('place_order', { p_slug: SLUG, p_items: [{ product_id: item.id, quantity: 1, addon_ids: [], notes: null }], p_zone_id: null, p_coupon_code: null,
  p_customer_name: `Cliente QA Som ${++seq}`, p_customer_phone: `(41) 90001-${seq}${RUN}`, p_fulfillment: 'pickup', p_payment_method: 'pix', p_address: null, p_change_for: null, p_notes: null }), 'pedido')
// pedido já confirmado: gera eventos de tempo real (UPDATE) sem ser "pedido novo"
const K = await place()
const kid = must(await owner.from('orders').select('id').eq('tenant_id', TID).eq('number', K.number).single(), 'K').id
must(await owner.rpc('update_order_status', { p_order: kid, p_status: 'confirmed' }), 'confirmar K')
const P1 = await place()
ok('pedidos de QA criados pela vitrine', P1.number > K.number, [K.number, P1.number])

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
await ctx.addInitScript(() => {
  window.__alerts = []
  window.addEventListener('ordena:alert-sound', (e) => window.__alerts.push(e.detail))
  // preferência da versão anterior ("som desligado"), gravada uma única vez antes do primeiro carregamento
  if (!localStorage.getItem('__qa_som')) { localStorage.setItem('ordena:alerta-som', 'off'); localStorage.setItem('__qa_som', '1') }
})
const errors = []
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) }) }
const page = await ctx.newPage(); watch(page)
const alerts = (p = page) => p.evaluate(() => window.__alerts)
const real = async (p = page) => (await alerts(p)).filter((a) => !a.test)
const banner = (p) => p.getByRole('status').filter({ hasText: 'ainda não abert' })
const ls = (p, k) => p.evaluate((k) => localStorage.getItem(k), k)
const soundBtn = (p) => p.getByRole('button', { name: /^Som de novo pedido:/ })
const gesture = async (p) => { await p.getByRole('heading', { name: 'Pedidos', level: 1 }).click(); await sleep(1200) }

await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: 'Entrar' }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })

console.log('# Migração da preferência antiga (som desligado)')
await page.goto(`${BASE}/app/${SLUG}/pedidos`)
await banner(page).waitFor({ timeout: 20000 })
ok('chave antiga removida e repetição migrada para "desligado"', (await ls(page, 'ordena:alerta-som')) === null && (await ls(page, 'ordena:alerta-repeticao')) === 'off',
  [await ls(page, 'ordena:alerta-som'), await ls(page, 'ordena:alerta-repeticao')])
ok('botão indica som desligado', (await soundBtn(page).getAttribute('aria-label')) === 'Som de novo pedido: desligado')
ok('aviso visual continua e explica que o som está desligado', (await banner(page).innerText()).includes('Som do alerta desligado neste aparelho.'))
await sleep(3000)
ok('desligado: nenhum toque', (await real()).length === 0, JSON.stringify(await alerts()))

console.log('# Bloco "Som de novo pedido": toque, Testar som e repetição')
await soundBtn(page).click()
const dlg = page.getByRole('dialog', { name: 'Som de novo pedido' })
await dlg.waitFor()
ok('janela com toque, "Ao receber pedido" e "Testar som"', await dlg.getByLabel('Toque').isVisible() && await dlg.getByLabel('Ao receber pedido').isVisible()
  && await dlg.getByRole('button', { name: 'Testar som' }).isVisible())
ok('seletor mostra "Desligado" (migrado)', (await dlg.getByLabel('Ao receber pedido').inputValue()) === 'off')
const toneOpts = await dlg.getByLabel('Toque').locator('option').allInnerTexts()
const repOpts = await dlg.getByLabel('Ao receber pedido').locator('option').allInnerTexts()
ok('4 toques e 5 repetições', toneOpts.length === 4 && repOpts.join('|') === 'Desligado|Tocar 1 vez|Tocar 2 vezes|Tocar 3 vezes|Repetir até aceitar', [toneOpts, repOpts])
await dlg.getByLabel('Toque').selectOption('urgente')
ok('toque salvo neste aparelho', (await ls(page, 'ordena:alerta-toque')) === 'urgente')
await dlg.getByRole('button', { name: 'Testar som' }).click()
await dlg.getByText('Som liberado neste aparelho.').waitFor({ timeout: 5000 }).catch(() => {})
const t1 = (await alerts()).filter((a) => a.test)
ok('"Testar som" toca o toque escolhido e libera o som', t1.length === 1 && t1[0].tone === 'urgente' && t1[0].played === true, JSON.stringify(t1))
ok('teste não conta como pedido', (await real()).length === 0)
await page.screenshot({ path: `${OUT}/01-som-janela.png` })
await dlg.getByLabel('Ao receber pedido').selectOption('1')
ok('repetição salva neste aparelho', (await ls(page, 'ordena:alerta-repeticao')) === '1')
await page.waitForFunction(() => window.__alerts.some((a) => !a.test), null, { timeout: 5000 }).catch(() => {})
await sleep(1500)
let r = await real()
ok('ao ligar, o pedido novo toca 1 vez com o toque escolhido', r.length === 1 && r[0].played === true && r[0].tone === 'urgente', JSON.stringify(r))
await dlg.getByRole('button', { name: 'Fechar' }).click()
ok('botão indica som ligado', (await soundBtn(page).getAttribute('aria-label')) === 'Som de novo pedido: ligado')
ok('aviso explica "toca 1 vez por pedido novo"', (await banner(page).innerText()).includes('O aviso sonoro toca 1 vez por pedido novo.'))

console.log('# Sem toque duplicado: eventos do tempo real e recarga')
must(await owner.rpc('update_order_status', { p_order: kid, p_status: 'preparing' }), 'K preparo')
await sleep(1500)
must(await owner.rpc('update_order_status', { p_order: kid, p_status: 'ready' }), 'K pronto')
await sleep(23000)
ok('eventos de outro pedido e o intervalo de 20 s não repetem o toque (1x)', (await real()).length === 1, JSON.stringify(await real()))
await page.reload(); await banner(page).waitFor({ timeout: 20000 })
await gesture(page)
await sleep(3000)
ok('recarregar a página não toca de novo o mesmo pedido', (await real()).length === 0, JSON.stringify(await alerts()))
ok('preferências mantidas após recarregar', (await ls(page, 'ordena:alerta-toque')) === 'urgente' && (await ls(page, 'ordena:alerta-repeticao')) === '1')

console.log('# Pedido novo toca uma vez')
const P2 = await place()
await page.getByRole('button', { name: new RegExp(`#${P2.number}\\b`) }).waitFor({ timeout: 20000 })
await sleep(4000)
r = await real()
ok('pedido novo toca 1 vez', r.length === 1 && r[0].played === true, JSON.stringify(r))

console.log('# Duas abas abertas: o mesmo pedido toca em uma só')
const page2 = await ctx.newPage(); watch(page2)
await page2.goto(`${BASE}/app/${SLUG}/pedidos`)
await banner(page2).waitFor({ timeout: 20000 })
await gesture(page2); await gesture(page)
await sleep(2000)
ok('a segunda aba não toca de novo pedidos já anunciados', (await real(page2)).length === 0, JSON.stringify(await alerts(page2)))
const before = [(await real(page)).length, (await real(page2)).length]
const P3 = await place()
await page2.getByRole('button', { name: new RegExp(`#${P3.number}\\b`) }).waitFor({ timeout: 20000 })
await page.getByRole('button', { name: new RegExp(`#${P3.number}\\b`) }).waitFor({ timeout: 20000 })
await sleep(25000)
const after = [(await real(page)).length - before[0], (await real(page2)).length - before[1]]
ok('pedido novo com 2 abas: 1 toque no total (sem repetir após 20 s)', after[0] + after[1] === 1, after)

console.log('# Configurações: mesmo bloco, sincronizado com a fila')
await page2.goto(`${BASE}/app/${SLUG}/configuracoes`)
const card = page2.locator('section').filter({ has: page2.getByRole('heading', { name: 'Som de novo pedido' }) })
await card.waitFor({ timeout: 20000 })
ok('cartão em Configurações com os valores deste aparelho', (await card.getByLabel('Toque').inputValue()) === 'urgente' && (await card.getByLabel('Ao receber pedido').inputValue()) === '1')
await card.getByLabel('Ao receber pedido').selectOption('until')
await card.getByLabel('Toque').selectOption('cozinha')
await page.waitForFunction(() => document.body.innerText.includes('O aviso sonoro repete até você abrir o pedido.'), null, { timeout: 5000 }).catch(() => {})
ok('a outra aba (fila) recebe a mudança na hora', (await banner(page).innerText()).includes('O aviso sonoro repete até você abrir o pedido.'))
await card.getByRole('button', { name: 'Testar som' }).click()
await sleep(800)
const t2 = (await alerts(page2)).filter((a) => a.test)
ok('"Testar som" em Configurações toca o toque escolhido', t2.at(-1)?.tone === 'cozinha', JSON.stringify(t2))
await card.screenshot({ path: `${OUT}/02-configuracoes.png` })
await page2.close()

console.log('# Celular')
const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
await mob.addCookies(await ctx.cookies())
const pm = await mob.newPage(); watch(pm)
await pm.goto(`${BASE}/entrar`)
await pm.getByLabel('E-mail').fill(qa.email); await pm.getByLabel('Senha').fill(qa.password)
await pm.getByRole('button', { name: 'Entrar' }).click()
await pm.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await pm.goto(`${BASE}/app/${SLUG}/pedidos`)
await soundBtn(pm).click()
const md = pm.getByRole('dialog', { name: 'Som de novo pedido' })
await md.waitFor()
const overflow = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
ok('janela no celular sem rolagem lateral', overflow <= 1, overflow)
await pm.screenshot({ path: `${OUT}/03-celular.png` })
await mob.close()

ok('sem erros no console', !errors.length, errors.slice(0, 5))
await browser.close()
await cancelOpen()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ pass, fail }))
process.exit(fail ? 1 : 0)
