// E2E das telas internas do proprietário (Design System, Fase E) contra o backend REAL, numa loja de QA isolada.
// Só leitura: abre cada tela (celular e desktop), espera o carregamento terminar e confere estrutura, estados
// vazios com orientação, ausência de erros e de rolagem lateral. Uma falha de carregamento é SIMULADA no navegador
// (page.route só na consulta do relatório) para conferir a mensagem com "Tentar de novo".
// Uso: QA_OWNER_FILE=dono.json BASE_URL=http://localhost:4173 node scripts/e2e-owner.mjs <slug-qa> <pasta-capturas> [vazia|com-dados]
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge é recusada.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.', MODE = 'vazia'] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
if ((await sb.auth.signInWithPassword(qa)).error) die('login de QA')
const mem = (await sb.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const ents = (await sb.rpc('get_my_entitlements', { p_tenant: mem.tenant_id })).data ?? []
const has = (k) => (Array.isArray(ents) ? ents : []).some((e) => (e.feature_key ?? e.key) === k && e.enabled !== false)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
fs.mkdirSync(OUT, { recursive: true })

// rota, título e o que a tela vazia deve orientar (só confere o vazio quando o plano libera a tela)
const SCREENS = [
  ['', 'Início'], ['cardapio', 'Cardápio', 'Seu cardápio está vazio'], ['combos', 'Combos', 'Nenhum combo cadastrado', 'combos'],
  ['estoque', 'Estoque', 'Nenhum produto com estoque controlado', 'inventory_management'], ['promocoes', 'Promoções', 'Nenhuma promoção', 'promotions'],
  ['cupons', 'Cupons', 'Nenhum cupom', 'coupons'], ['clientes', 'Clientes', 'Nenhum cliente ainda', 'customer_management'], ['crm', 'CONNECT CRM', null, 'crm'],
  ['divulgacao', 'WhatsApp e divulgação'], ['financeiro', 'Financeiro', 'Nenhum lançamento no período', 'financial_management'],
  ['relatorios', 'Relatórios'], ['analises', 'Análises avançadas', null, 'advanced_analytics'], ['entregas', 'Entregas', 'Nenhuma entrega pendente', 'delivery_management'],
  ['equipe', 'Equipe'], ['configuracoes', 'Configurações'], ['assinatura', 'Plano e assinatura'],
]

const browser = await chromium.launch()
for (const [dev, opt] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1280, height: 860 } }]]) {
  console.log(`# Telas do proprietário (${MODE}) — ${dev}`)
  const ctx = await browser.newContext({ ...opt, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', (e) => errs.push(`${page.url()}: ${e.message}`))
  const writes = []; page.on('request', (r) => { if (r.method() !== 'GET' && /\/rest\/v1\/(?!rpc\/)/.test(r.url())) writes.push(r.method() + ' ' + r.url()) })
  await page.goto(BASE + '/entrar')
  await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app/, { timeout: 20000 })
  const main = page.locator('main')
  for (const [path, title, empty, feature] of SCREENS) {
    await page.goto(`${BASE}/app/${SLUG}${path ? '/' + path : ''}`)
    const locked = feature && !has(feature)
    // pronto = título da tela (ou aviso de recurso de outro plano) e nenhum esqueleto/carregando na área principal
    const head = locked ? main.getByText(/plano/i).first() : main.getByRole('heading', { name: title, exact: true })
    const shown = await head.waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
    // carregando = região de status do app; a região de anúncios do arraste (dnd kit, id DndLiveRegion-*) fica sempre na tela e não conta
    const settled = await page.waitForFunction(() => !document.querySelector('main [role="status"][aria-live]:not([id^="DndLiveRegion"])'), null, { timeout: 20000 }).then(() => true).catch(() => false)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    const stuck = await main.getByText('Não foi possível carregar').count()
    ok(`${title || 'Início'}: abre${locked ? ' (recurso de outro plano)' : ''}, termina de carregar, sem erro e sem rolagem lateral`, shown && settled && !overflow && !stuck,
      JSON.stringify({ shown, settled, overflow, stuck }))
    if (MODE === 'vazia' && empty && !locked) {
      const e = main.getByText(empty, { exact: true })
      const guided = await e.isVisible() && (await e.locator('xpath=..').innerText()).length > empty.length + 20
      ok(`${title}: tela vazia com orientação ("${empty}")`, guided)
    }
    if (dev === 'desktop') await page.screenshot({ path: `${OUT}/${MODE}-${path || 'inicio'}.png`, fullPage: true })
  }
  if (MODE === 'vazia' && dev === 'desktop') {
    const chart = await page.goto(`${BASE}/app/${SLUG}`).then(() => main.getByText('Ainda não há vendas nesse período').waitFor({ timeout: 20000 }).then(() => true).catch(() => false))
    ok('Início sem vendas: gráfico explica que ainda não há vendas (sem números inventados)', chart)
  }
  if (MODE === 'com-dados' && dev === 'desktop') {
    await page.goto(`${BASE}/app/${SLUG}`)
    const img = main.getByRole('img', { name: 'Gráfico de vendas dos últimos 7 dias' })
    await img.waitFor({ timeout: 20000 })
    // hoje tem vendas: a barra de hoje (a última) é a maior e precisa aparecer de verdade, não com 3 px (o mínimo)
    // pré-condição conferida no servidor: sem vendas hoje, a falha é da loja de teste, não do gráfico
    const week = (await sb.rpc('dashboard_summary', { p_tenant: mem.tenant_id })).data?.last_7_days ?? []
    const salesToday = Number(week.at(-1)?.sales ?? 0)
    const h = await img.evaluate((e) => { const bars = [...e.querySelectorAll('[title]')]; return { top: e.getBoundingClientRect().height, last: bars.at(-1).getBoundingClientRect().height } })
    ok('Início com vendas: barra de hoje aparece no gráfico', salesToday > 0 && h.last > h.top * 0.5,
      salesToday > 0 ? JSON.stringify(h) : 'pré-condição: a loja não tem vendas hoje (no banco local, rode qa-local.mjs seed-sales antes)')
  }
  if (dev === 'desktop') {
    // falha simulada só no navegador: a tela mostra o problema e se recupera com "Tentar de novo"
    let failOnce = true
    await page.route('**/rest/v1/rpc/report_sales', (r) => { if (failOnce) { failOnce = false; return r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"indisponível (simulado)"}' }) } return r.continue() })
    await page.goto(`${BASE}/app/${SLUG}/relatorios`)
    const err = main.getByText('Não foi possível carregar esta tela', { exact: true })
    const showed = await err.waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
    ok('falha ao carregar mostra mensagem (não fica carregando para sempre)', showed)
    await main.getByRole('button', { name: 'Tentar de novo' }).click()
    await err.waitFor({ state: 'detached', timeout: 20000 }).catch(() => {})
    ok('"Tentar de novo" carrega a tela', !(await err.isVisible()) && await main.getByText('Vendas', { exact: false }).first().isVisible())
    await page.unroute('**/rest/v1/rpc/report_sales')
  }
  ok('nenhuma escrita no banco ao navegar', writes.length === 0, writes.join(' | '))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
