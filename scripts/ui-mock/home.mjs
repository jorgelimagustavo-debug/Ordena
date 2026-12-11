// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/home.mjs <pasta-das-capturas>
// Página inicial pública com o Supabase 100% SIMULADO no navegador (page.route): nenhuma chamada sai
// para o projeto real. Os planos abaixo são fixtures de teste e nunca vão para produção.
// A lista "Lojas no ORDENA" saiu da inicial (11/12/2026): o teste confirma que ela não aparece e que a página
// nem consulta as lojas. Estados dos planos: ok e erro (500 e depois "Tentar de novo"), em iPhone 13, iPad Mini e desktop.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = process.argv[2]
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
// PNG 1×1 laranja (só para o layout do teste: em produção as imagens são as reais da loja)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

// Planos e recursos de teste (só no navegador simulado; em produção vêm das tabelas plans/feature_catalog).
const ver = (price, trial) => ({ id: 'v' + price, price_monthly: price, price_yearly: price * 10, yearly_discount_pct: 0, trial_days: trial, promo_discount_pct: 0 })
const ent = (k, on, lim = null) => ({ feature_key: k, enabled: on, limit_value: lim, config: {} })
const PLANS = [
  { id: 'p1', code: 'basic', name: 'QA Básico', description: 'Plano de teste básico', highlight: null, sort_order: 1, version: { ...ver(49, 7), entitlements: [ent('products', true, 50), ent('categories', true, 15), ent('whatsapp', true), ent('reports', false)] } },
  { id: 'p2', code: 'pro', name: 'QA Pro', description: 'Plano de teste pro', highlight: 'Mais escolhido', sort_order: 2, version: { ...ver(99, 14), entitlements: [ent('products', true, null), ent('categories', true, null), ent('whatsapp', true), ent('reports', true)] } },
]
const FEATURES = [
  { key: 'products', kind: 'limit', name: 'Produtos', sort_order: 1 },
  { key: 'categories', kind: 'limit', name: 'Categorias', sort_order: 1 },
  { key: 'whatsapp', kind: 'feature', name: 'Pedido no WhatsApp', sort_order: 2 },
  { key: 'reports', kind: 'feature', name: 'Relatórios', sort_order: 3 },
]

const DEVICES = [
  ['iphone', devices['iPhone 13']],
  ['ipad', devices['iPad Mini']],
  ['desktop', { viewport: { width: 1440, height: 900 } }],
]

const browser = await chromium.launch()
for (const [dev, desc] of DEVICES) {
  for (const mode of ['ok', 'error']) {
    console.log(`— ${dev} · ${mode}`)
    const ctx = await browser.newContext(desc)
    const page = await ctx.newPage()
    const errs = [], external = [], writes = [], rpcs = []
    page.on('pageerror', (e) => errs.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()) })
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u)
      if (u.startsWith(SB) && !['GET', 'OPTIONS', 'HEAD'].includes(r.method())) writes.push(`${r.method()} ${u}`)
    })
    let planCalls = 0
    await page.route(`${SB}/**`, async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
      if (p.startsWith('/storage/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      if (p.includes('/rpc/')) rpcs.push(p)
      if (p.endsWith('/rest/v1/plans')) { planCalls++; return mode === 'error' && planCalls === 1 ? json({ message: 'falha simulada' }, 500) : json(PLANS) }
      if (p.endsWith('/rest/v1/feature_catalog')) return json(FEATURES)
      return json([])
    })

    await page.goto(BASE + '/')
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.locator('#planos').waitFor()
    const main = () => page.locator('main').innerText()

    ok('título da aba', (await page.title()) === 'ORDENA — Peça direto das lojas')
    ok('título principal', /Peça direto das lojas/.test(await page.getByRole('heading', { level: 1 }).innerText()))
    ok('"Para lojistas" no topo', await page.locator('header').getByRole('link', { name: 'Para lojistas' }).isVisible())
    ok('"Para lojistas" no rodapé', await page.locator('footer').getByRole('link', { name: 'Para lojistas' }).isVisible())
    ok('termos e privacidade no rodapé', (await page.locator('footer a[href="/termos"]').count()) === 1 && (await page.locator('footer a[href="/privacidade"]').count()) === 1)

    if (dev === 'desktop') {
      await page.keyboard.press('Tab')
      const skip = await page.evaluate(() => document.activeElement?.textContent)
      ok('primeiro Tab: "Ir para o conteúdo"', skip === 'Ir para o conteúdo', skip)
      await page.keyboard.press('Tab')
      const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth}` })
      ok('foco visível', !outline.startsWith('none') && outline !== 'auto 0px', outline)
    }
    // A lista de lojas saiu da inicial: nada de "Lojas no ORDENA", cartões, filtros ou busca, e nenhuma consulta às lojas.
    const t0 = await main()
    ok('sem a seção "Lojas no ORDENA"', !t0.includes('Lojas no ORDENA') && (await page.locator('#lojas').count()) === 0)
    ok('sem cartões, categorias ou busca de lojas', (await page.locator('main a[href^="/qa-"]').count()) === 0
      && (await page.locator('[aria-label="Filtrar por categoria"]').count()) === 0 && (await page.locator('input[type="search"]').count()) === 0)
    ok('a inicial não consulta as lojas', rpcs.length === 0, rpcs.join(','))
    ok('"Como funciona" logo após o topo', (await page.getByRole('heading', { name: 'Como funciona' }).count()) === 1)

    // Página do lojista dentro da inicial (sem botão de demonstração; "Conhecer o ORDENA" vai ao cadastro).
    const hero = page.locator('section[aria-labelledby="hero-title"]')
    ok('sem botão "Ver lojas"/demonstração no topo da página', (await hero.getByRole('link', { name: /Ver lojas|demonstra/i }).count()) === 0
      && !/demonstra/i.test(await page.locator('body').innerText()))
    const know = page.getByRole('link', { name: 'Conhecer o ORDENA' })
    ok('"Conhecer o ORDENA" sempre leva a /cadastro', (await know.count()) === 2 && (await know.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).every((h) => h === '/cadastro'))
    const ms = page.locator('#para-lojistas')
    const mt = await ms.innerText()
    ok('textos do lojista', mt.includes('Cardápio digital, pedidos e gestão do seu delivery em um só lugar') && mt.includes('Seu cliente monta o pedido na sua loja online e envia pelo WhatsApp'))
    ok('4 benefícios do lojista', ['Loja própria', 'Pedido no WhatsApp', 'Painel em tempo real', 'Equipe com permissões'].every((t) => mt.includes(t)))
    ok('"Já tenho conta" leva ao login', (await ms.getByRole('link', { name: 'Já tenho conta' }).getAttribute('href')) === '/entrar')
    if (mode === 'error') {
      await page.getByText('Não foi possível carregar os planos').waitFor()
      await ms.getByRole('button', { name: 'Tentar de novo' }).click()
    }
    await ms.getByRole('radiogroup', { name: 'Periodicidade' }).waitFor()
    const cards = ms.locator('#planos > ul > li')
    ok('planos vindos do servidor', (await cards.count()) === 2 && (await cards.nth(1).innerText()).includes('Mais escolhido') && (await cards.nth(0).innerText()).includes('7 dias de teste grátis'))
    ok('preço mensal', (await cards.nth(0).innerText()).replace(/\s/g, '').includes('R$49,00/mês'), await cards.nth(0).innerText())
    ok('limite real do plano', (await cards.nth(0).innerText()).includes('Até 50 produtos') && (await cards.nth(1).innerText()).includes('Produtos ilimitados'))
    ok('concordância: "Categorias ilimitadas"', (await cards.nth(1).innerText()).includes('Categorias ilimitadas') && !(await cards.nth(1).innerText()).includes('Categorias ilimitados')
      && (await cards.nth(0).innerText()).includes('Até 15 categorias'))
    ok('botão de cada plano leva ao cadastro com o plano', (await cards.nth(1).getByRole('link').getAttribute('href')) === '/cadastro?plano=pro')
    await ms.getByRole('radio', { name: 'Anual' }).click()
    ok('alternar para anual', (await ms.getByRole('radio', { name: 'Anual' }).getAttribute('aria-checked')) === 'true' && (await cards.nth(0).innerText()).includes('cobrados por ano'))
    await ms.getByRole('radio', { name: 'Mensal' }).click()
    const rows = await ms.locator('table tbody tr').allInnerTexts()
    ok('comparativo de recursos', rows.length === 2 && rows[0].includes('Pedido no WhatsApp'))
    ok('recurso fora do plano marcado', (await ms.locator('table [aria-label="Não incluído"]').count()) === 1)

    // Sem dados que não existem no ORDENA.
    const all = await page.locator('body').innerText()
    ok('sem nota, avaliação ou distância', !/avalia|★|estrelas|\d+(,\d+)? ?km\b/i.test(all))
    // Layout e acessibilidade.
    ok('sem rolagem horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const small = await page.evaluate(() => [...document.querySelectorAll('a, button, input')].filter((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || e.closest('.sr-only') || e.classList.contains('sr-only')) return false
      return r.height < 44 || r.width < 44
    }).map((e) => `${e.tagName}:${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}`))
    ok('alvos de toque ≥ 44 px', small.length === 0, small.join(' | '))
    if (OUT) await page.screenshot({ path: `${OUT}/home-${dev}-${mode}.png`, fullPage: true })

    if (mode === 'ok') {
      await page.locator('header').getByRole('link', { name: 'Para lojistas' }).click()
      await page.waitForURL('**/#para-lojistas'); await page.waitForTimeout(300)
      ok('"Para lojistas" leva à seção do lojista na própria página', new URL(page.url()).pathname === '/' && await page.locator('#lojista-title').isVisible()
        && await page.locator('#lojista-title').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight }))
      await page.goto(BASE + '/para-lojistas'); await page.waitForURL('**/#para-lojistas'); await page.locator('#lojista-title').waitFor(); await page.waitForTimeout(300)
      ok('endereço antigo /para-lojistas cai na seção do lojista', new URL(page.url()).pathname === '/'
        && await page.locator('#lojista-title').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight }))
    }
    ok('sem erros de JS', errs.length === 0, errs.join(' | '))
    ok('nenhuma chamada fora do app e do Supabase simulado', external.length === 0, external.join(' | '))
    ok('nenhuma escrita', writes.length === 0, writes.join(' | '))
    await ctx.close()
  }
}
await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
