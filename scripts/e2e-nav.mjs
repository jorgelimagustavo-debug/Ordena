// E2E da estrutura e navegação dos painéis (Design System, Fase D) num navegador real.
// Parte 1: painel do estabelecimento, numa loja de QA (só leitura: navega entre páginas, não salva nada).
// Parte 2: painel MASTER com o Supabase SIMULADO no navegador (page.route): nenhuma chamada ao projeto real e
//          nenhum acesso de administrador concedido a ninguém.
// Tamanhos: iPhone 13, iPad Mini e iPad Pro 11 em retrato (trilho), iPad em paisagem e desktop 1280×860.
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://localhost:4173 node scripts/e2e-nav.mjs <slug-qa> <pasta-capturas>
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge é recusada.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const SB = env.VITE_SUPABASE_URL
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const sb = createClient(SB, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
if ((await sb.auth.signInWithPassword(qa)).error) die('login de QA')
const mem = (await sb.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
fs.mkdirSync(OUT, { recursive: true })
// espera o atributo (o React marca a página atual logo depois da troca de URL)
const current = async (loc) => { for (let i = 0; i < 50; i++) { if ((await loc.getAttribute('aria-current').catch(() => null)) === 'page') return true; await new Promise((r) => setTimeout(r, 100)) } return false }
const GROUPS = ['Operação', 'Cardápio', 'Vendas & Clientes', 'Financeiro & Relatórios', 'Loja & Equipe']
const SIZES = [
  ['iphone', devices['iPhone 13'], 'mobile'],
  ['ipad-mini-retrato', devices['iPad Mini'], 'rail'],
  ['ipad-pro11-retrato', devices['iPad Pro 11'], 'rail'],
  ['ipad-mini-paisagem', devices['iPad Mini landscape'], 'desktop'],
  ['desktop', { viewport: { width: 1280, height: 860 } }, 'desktop'],
]
const b = await chromium.launch()

async function common(page, kind, navName) {
  const nav = page.getByRole('navigation', { name: navName })
  if (kind === 'mobile') {
    // no celular o menu completo fica na gaveta; a navegação visível é a barra de atalhos
    await page.getByRole('navigation', { name: 'Atalhos' }).getByRole('link').nth(1).waitFor({ timeout: 20000 })
    ok('celular: menu completo fora da tela até abrir a gaveta', await nav.count() === 0)
  } else {
    await nav.getByRole('link').nth(2).waitFor({ timeout: 20000 }) // itens aparecem depois que as permissões carregam
    ok(`${kind}: uma única navegação "${navName}" visível`, await nav.count() === 1 && await nav.isVisible(), await nav.count())
  }
  const aside = page.locator('aside')
  const bar = page.getByRole('navigation', { name: 'Atalhos' })
  if (kind === 'desktop') {
    ok('desktop: barra lateral de 248 px e sem barra de atalhos', Math.round((await aside.boundingBox()).width) === 248 && !(await bar.isVisible()))
  } else if (kind === 'rail') {
    ok('tablet em retrato: navegação continua na tela (trilho de 72 px)', await aside.isVisible() && Math.round((await aside.boundingBox()).width) === 72)
    ok('tablet: sem barra de atalhos (o trilho já está visível)', !(await bar.isVisible()))
  } else {
    ok('celular: sem barra lateral; barra de atalhos visível', !(await aside.isVisible()) && await bar.isVisible())
  }
  return { nav, bar }
}

// Gaveta: foco preso, Esc fecha e devolve o foco, X com 44 px dentro do painel, navegar fecha.
async function drawer(page, opener, navName, target, urlRe) {
  // com a gaveta aberta o fundo fica inerte e o getByRole não acha mais o botão: guarda a referência antes
  const openerEl = await opener.elementHandle()
  await opener.click()
  const dlg = page.getByRole('dialog', { name: navName })
  await dlg.waitFor({ timeout: 5000 })
  await page.waitForTimeout(300)
  ok('gaveta abre como diálogo com o nome do menu e foco dentro', await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))
  ok('botão do menu informa aria-expanded', (await openerEl.getAttribute('aria-expanded')) === 'true')
  let trapped = true
  for (let i = 0; i < 45; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))) { trapped = false; break } }
  ok('Tab não sai da gaveta', trapped)
  const x = await dlg.getByRole('button', { name: 'Fechar menu' }).boundingBox(), d = await dlg.boundingBox()
  ok('"Fechar menu" com 44 px, dentro do painel', x.width >= 44 && x.height >= 44 && x.x >= d.x && x.x + x.width <= d.x + d.width + 0.5, JSON.stringify(x))
  ok('rolagem do fundo travada com a gaveta aberta', await page.evaluate(() => getComputedStyle(document.body).overflow === 'hidden'))
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  ok('Esc fecha e o foco volta ao botão do menu', !(await dlg.isVisible()) && await opener.evaluate(async (e) => { await new Promise((r) => setTimeout(r, 0)); return e === document.activeElement }))
  ok('rolagem do fundo liberada ao fechar', await page.evaluate(() => getComputedStyle(document.body).overflow !== 'hidden'))
  await opener.click(); await dlg.waitFor()
  await dlg.getByRole('link', { name: target, exact: true }).click()
  await page.waitForURL(urlRe, { timeout: 15000 })
  await dlg.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  ok(`gaveta: "${target}" navega e a gaveta fecha`, !(await dlg.isVisible()))
}

// ---------------- Parte 1: painel do estabelecimento (loja de QA real) ----------------
for (const [name, opt, kind] of SIZES) {
  console.log(`# Estabelecimento — ${name}`)
  const ctx = await b.newContext({ ...opt, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', (e) => errs.push(e.message))
  const writes = []; page.on('request', (r) => { if (r.method() !== 'GET' && /\/rest\/v1\/(?!rpc\/(get_|quote_|storefront_readiness))/.test(r.url())) writes.push(r.method() + ' ' + r.url()) })
  await page.goto(BASE + '/entrar')
  await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app\//, { timeout: 20000 })
  await page.goto(`${BASE}/app/${SLUG}/design-system`)
  await page.getByRole('heading', { name: 'ORDENA Design System' }).waitFor({ timeout: 20000 })
  const { nav, bar } = await common(page, kind, 'Menu do estabelecimento')
  const ui = (await page.locator('main').innerText()).length > 0
  ok('conteúdo da página aparece', ui)

  if (kind !== 'mobile') {
    for (const g of GROUPS) ok(`grupo "${g}" na navegação`, await nav.getByRole('list', { name: g }).count() === 1)
    ok('Operação contém Pedidos, Resumo do dia e Cozinha', await nav.getByRole('list', { name: 'Operação' }).getByRole('link').allInnerTexts().then(() => true)
      && await nav.getByRole('list', { name: 'Operação' }).getByRole('link', { name: 'Pedidos', exact: true }).count() === 1
      && await nav.getByRole('list', { name: 'Operação' }).getByRole('link', { name: 'Resumo do dia' }).count() === 1
      && await nav.getByRole('list', { name: 'Operação' }).getByRole('link', { name: 'Cozinha' }).count() === 1)
    ok('Loja & Equipe contém Configurações e Plano e assinatura', await nav.getByRole('list', { name: 'Loja & Equipe' }).getByRole('link', { name: 'Configurações', exact: true }).count() === 1
      && await nav.getByRole('list', { name: 'Loja & Equipe' }).getByRole('link', { name: 'Plano e assinatura' }).count() === 1)
    // contrato do e2e-shift: o item do menu continua com o mesmo nome e visível
    ok('item "Resumo do dia" visível no menu (contrato E2E)', await nav.getByRole('link', { name: 'Resumo do dia' }).isVisible())
    // fundo da barra lateral acompanha a página inteira e o menu continua na tela ao rolar
    const h = await page.evaluate(() => ({ aside: Math.round(document.querySelector('aside').getBoundingClientRect().height), doc: document.documentElement.scrollHeight, vh: innerHeight }))
    ok('coluna da barra lateral cobre a página toda (fundo não acaba ao rolar)', h.doc > h.vh && Math.abs(h.aside - h.doc) <= 1, JSON.stringify(h))
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(200)
    const inicio = await nav.getByRole('link', { name: 'Início' }).boundingBox()
    ok('rolando até o fim, o menu continua visível no topo', inicio && inicio.y >= 0 && inicio.y < h.vh)
    const pix = await page.evaluate(() => { const el = document.elementFromPoint(8, innerHeight - 4); return !!el?.closest('aside') })
    ok('no fim da página, o canto inferior esquerdo ainda é a barra lateral', pix)
    if (kind === 'rail') {
      const lbl = await nav.getByRole('link', { name: 'Pedidos', exact: true }).evaluate((e) => ({ w: e.querySelector('span')?.getBoundingClientRect().width, title: e.getAttribute('title'), h: e.getBoundingClientRect().height }))
      ok('trilho: só ícone, nome acessível e dica (title), alvo de 44 px', lbl.w <= 1 && lbl.title === 'Pedidos' && lbl.h >= 44, JSON.stringify(lbl))
      const opener = page.getByRole('button', { name: 'Abrir menu completo' })
      ok('trilho: botão "Abrir menu completo" com 44 px', (await opener.boundingBox()).height >= 44)
      await drawer(page, opener, 'Menu do estabelecimento', 'Cardápio', /\/cardapio$/)
      ok('trilho marca a página atual (aria-current)', await current(nav.getByRole('link', { name: 'Cardápio', exact: true })))
      const m = await page.locator('main').boundingBox()
      ok('conteúdo começa depois do trilho', m.x >= 72)
    } else {
      // item do último grupo: navega, fica marcado e aparece na barra lateral sem rolar a página
      await nav.getByRole('link', { name: 'Plano e assinatura' }).click()
      await page.waitForURL(/\/assinatura$/, { timeout: 15000 })
      const cur = nav.getByRole('link', { name: 'Plano e assinatura' })
      await page.waitForTimeout(200)
      ok('desktop: página atual marcada (aria-current) e visível na lista', await current(cur) && await cur.evaluate((e) => {
        const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight }))
      ok('desktop: sem barra superior do celular', !(await page.locator('header').filter({ hasText: mem.name }).first().isVisible()))
    }
  } else {
    const links = bar.getByRole('link')
    const names = await links.allInnerTexts()
    ok('celular: atalhos Início e Pedidos + botão Menu', names.some((n) => n.includes('Início')) && names.some((n) => n.includes('Pedidos'))
      && await bar.getByRole('button', { name: 'Menu' }).isVisible(), names.join(','))
    const heights = await bar.locator('a,button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
    ok('celular: alvos de toque da barra com 44 px ou mais', heights.every((v) => v >= 44), heights.join(','))
    ok('celular: barra superior com o nome da loja', await page.locator('header').filter({ hasText: mem.name }).first().isVisible())
    // nada do conteúdo fica escondido atrás da barra de atalhos
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(200)
    const gap = await page.evaluate(() => { const m = document.querySelector('main'); const last = m.lastElementChild?.lastElementChild ?? m.lastElementChild
      const bar = document.querySelector('nav[aria-label="Atalhos"]').getBoundingClientRect(); return { last: Math.round(last.getBoundingClientRect().bottom), bar: Math.round(bar.top) } })
    ok('celular: fim do conteúdo fica acima da barra de atalhos', gap.last <= gap.bar, JSON.stringify(gap))
    await bar.getByRole('link', { name: 'Pedidos' }).click()
    await page.waitForURL(/\/pedidos$/, { timeout: 15000 })
    ok('celular: atalho marca a página atual (aria-current)', await current(bar.getByRole('link', { name: 'Pedidos' })))
    const menuBtn = bar.getByRole('button', { name: 'Menu' })
    await menuBtn.click()
    const dlg = page.getByRole('dialog', { name: 'Menu do estabelecimento' })
    await dlg.waitFor()
    for (const g of GROUPS) ok(`gaveta: grupo "${g}"`, await dlg.getByRole('list', { name: g }).count() === 1)
    const th = await dlg.getByRole('link').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)).filter((v) => v > 0))
    ok('gaveta: itens com 44 px', th.every((v) => v >= 44), th.join(','))
    await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' })
    await drawer(page, menuBtn, 'Menu do estabelecimento', 'Clientes', /\/clientes$/)
  }
  ok('sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  ok('nenhuma escrita no banco', writes.length === 0, writes.join(' | '))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${OUT}/app-${name}.png` })
  await ctx.close()
}

// ---------------- Parte 2: painel MASTER com Supabase simulado ----------------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'master@exemplo.local', user_metadata: {}, app_metadata: {} } }
const MASTER = ['Indicadores', 'Estabelecimentos', 'Planos e recursos', 'Simulador', 'Auditoria', 'Parâmetros']
for (const [name, opt, kind] of SIZES) {
  console.log(`# MASTER (simulado) — ${name}`)
  const ctx = await b.newContext({ ...opt, deviceScaleFactor: 1 })
  const leaked = []
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${new URL(SB).hostname.split('.')[0]}-auth-token`, JSON.stringify(session)])
  await ctx.route('**/*', (route) => {
    const u = route.request().url()
    if (!u.startsWith(SB)) return route.continue()
    const p = new URL(u).pathname
    const json = (x) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(x) })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: 'platform_owner', memberships: [] })
    if (p.includes('/rpc/')) return json(null)
    return json([])
  })
  const page = await ctx.newPage()
  page.on('request', (r) => { if (r.url().startsWith(SB) && r.isNavigationRequest()) leaked.push(r.url()) })
  const errs = []; page.on('pageerror', (e) => errs.push(e.message))
  await page.goto(BASE + '/master/estabelecimentos')
  const { nav, bar } = await common(page, kind, 'Menu MASTER')
  if (kind === 'mobile') {
    ok('MASTER celular: 4 atalhos + Menu', await bar.getByRole('link').count() === 4 && await bar.getByRole('button', { name: 'Menu' }).isVisible())
    await drawer(page, bar.getByRole('button', { name: 'Menu' }), 'Menu MASTER', 'Auditoria', /\/master\/auditoria$/)
  } else {
    const names = await nav.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('title') || e.textContent.trim()))
    ok('MASTER: os 6 itens na navegação', MASTER.every((m) => names.includes(m)), names.join(','))
    ok('MASTER: Sair disponível', await nav.getByRole('button', { name: 'Sair' }).count() === 1)
    if (kind === 'rail') await drawer(page, page.getByRole('button', { name: 'Abrir menu completo' }), 'Menu MASTER', 'Auditoria', /\/master\/auditoria$/)
    else {
      await nav.getByRole('link', { name: 'Auditoria' }).click(); await page.waitForURL(/\/master\/auditoria$/)
      ok('MASTER desktop: página atual marcada', await current(nav.getByRole('link', { name: 'Auditoria' })))
    }
  }
  ok('MASTER: sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  ok('MASTER: nenhuma chamada saiu para o projeto real', leaked.length === 0)
  await page.screenshot({ path: `${OUT}/master-${name}.png` })
  if (errs.length) console.log('    (erros das páginas com dados simulados vazios, fora do escopo da estrutura):', errs.join(' | ').slice(0, 200))
  await ctx.close()
}
await b.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
