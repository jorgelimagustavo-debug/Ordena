// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/home.mjs <pasta-das-capturas>
// Página inicial pública (Fase H.3) com o Supabase 100% SIMULADO no navegador (page.route): nenhuma chamada sai
// para o projeto real. As lojas abaixo são fixtures de teste e nunca vão para produção.
// Estados: vazio, 1 loja, várias lojas e erro (500 e depois "Tentar de novo"), em iPhone 13, iPad Mini e desktop.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = process.argv[2]
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
// PNG 1×1 laranja (só para o layout do teste: em produção as imagens são as reais da loja)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

const st = (o) => ({ description: null, logo_path: null, cover_path: null, neighborhood: null, city: null, state: null,
  is_open: true, estimated_minutes: null, accepts_delivery: true, accepts_pickup: false, ...o })
const MANY = [
  st({ slug: 'qa-pizza-centro', name: 'QA Pizza Centro', segment: 'pizzaria', logo_path: 't1/logo.png', cover_path: 't1/cover.png', neighborhood: 'Centro', city: 'Curitiba', state: 'PR', estimated_minutes: 40, accepts_pickup: true }),
  st({ slug: 'qa-forno-norte', name: 'QA Forno Norte', segment: 'pizzaria', is_open: false, city: 'Curitiba', state: 'PR', estimated_minutes: 50 }),
  st({ slug: 'qa-burger', name: 'QA Burger da Esquina', segment: 'hamburgueria', logo_path: 't3/logo.png', neighborhood: 'Batel', city: 'Curitiba', state: 'PR', estimated_minutes: 30 }),
  st({ slug: 'qa-gelato', name: 'QA Gelato', segment: 'sorveteria', accepts_delivery: false, accepts_pickup: true, neighborhood: 'Água Verde', city: 'Curitiba', state: 'PR' }),
  st({ slug: 'qa-cafe', name: 'QA Café Manhã', segment: 'cafeteria', is_open: false, cover_path: 't5/cover.png', city: 'Londrina', state: 'PR' }),
  st({ slug: 'qa-restaurante', name: 'QA Restaurante Caseiro com Nome Bem Comprido Para Testar', segment: 'restaurante', estimated_minutes: 45, accepts_pickup: true }),
  st({ slug: 'qa-outro', name: 'QA Açaí', segment: null }),
]
const ONE = [MANY[0]]

// Planos e recursos de teste (só no navegador simulado; em produção vêm das tabelas plans/feature_catalog).
const ver = (price, trial) => ({ id: 'v' + price, price_monthly: price, price_yearly: price * 10, yearly_discount_pct: 0, trial_days: trial, promo_discount_pct: 0 })
const ent = (k, on, lim = null) => ({ feature_key: k, enabled: on, limit_value: lim, config: {} })
const PLANS = [
  { id: 'p1', code: 'basic', name: 'QA Básico', description: 'Plano de teste básico', highlight: null, sort_order: 1, version: { ...ver(49, 7), entitlements: [ent('products', true, 50), ent('whatsapp', true), ent('reports', false)] } },
  { id: 'p2', code: 'pro', name: 'QA Pro', description: 'Plano de teste pro', highlight: 'Mais escolhido', sort_order: 2, version: { ...ver(99, 14), entitlements: [ent('products', true, null), ent('whatsapp', true), ent('reports', true)] } },
]
const FEATURES = [
  { key: 'products', kind: 'limit', name: 'Produtos', sort_order: 1 },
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
  for (const mode of ['empty', 'one', 'many', 'error']) {
    console.log(`— ${dev} · ${mode}`)
    const ctx = await browser.newContext(desc)
    const page = await ctx.newPage()
    const errs = [], external = [], writes = [], rpcs = []
    page.on('pageerror', (e) => errs.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()) })
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u)
      if (u.startsWith(SB) && !['GET', 'OPTIONS', 'HEAD'].includes(r.method()) && !/\/rpc\/list_public_stores$/.test(new URL(u).pathname)) writes.push(`${r.method()} ${u}`)
    })
    let calls = 0, planCalls = 0
    await page.route(`${SB}/**`, async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
      if (p.startsWith('/storage/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      if (p.endsWith('/rpc/list_public_stores')) {
        rpcs.push(p); calls++
        if (mode === 'error' && calls === 1) return json({ message: 'falha simulada' }, 500)
        return json(mode === 'empty' ? [] : mode === 'one' ? ONE : MANY)
      }
      if (p.endsWith('/rest/v1/plans')) { planCalls++; return mode === 'error' && planCalls === 1 ? json({ message: 'falha simulada' }, 500) : json(PLANS) }
      if (p.endsWith('/rest/v1/feature_catalog')) return json(FEATURES)
      return json([])
    })

    await page.goto(BASE + '/')
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.waitForFunction(() => !document.querySelector('[aria-label="Carregando lojas"]'), null, { timeout: 15000 })
    const main = () => page.locator('main').innerText()

    ok('título da aba', (await page.title()) === 'ORDENA — Peça direto das lojas')
    ok('título principal', /Peça direto das lojas/.test(await page.getByRole('heading', { level: 1 }).innerText()))
    ok('"Para lojistas" no topo', await page.locator('header').getByRole('link', { name: 'Para lojistas' }).isVisible())
    ok('"Para lojistas" no rodapé', await page.locator('footer').getByRole('link', { name: 'Para lojistas' }).isVisible())
    ok('termos e privacidade no rodapé', (await page.locator('footer a[href="/termos"]').count()) === 1 && (await page.locator('footer a[href="/privacidade"]').count()) === 1)

    if (dev === 'desktop') {
      await page.keyboard.press('Tab')
      const skip = await page.evaluate(() => document.activeElement?.textContent)
      ok('primeiro Tab: "Ir para as lojas"', skip === 'Ir para as lojas', skip)
      await page.keyboard.press('Tab')
      const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth}` })
      ok('foco visível', !outline.startsWith('none') && outline !== 'auto 0px', outline)
    }
    if (mode === 'empty') {
      const t = await main()
      ok('vazio: aviso honesto', t.includes('As primeiras lojas estão chegando') && t.includes('Assim que uma loja publicar o cardápio'))
      ok('vazio: sem cartões nem filtros', (await page.locator('main a[href^="/qa-"]').count()) === 0 && (await page.locator('[aria-label="Filtrar por categoria"]').count()) === 0)
      ok('vazio: convite ao lojista', await page.getByRole('link', { name: 'Quero minha loja aqui' }).isVisible())
    }
    if (mode === 'error') {
      ok('erro: mensagem', (await main()).includes('Não foi possível carregar as lojas'))
      await page.getByRole('region', { name: 'Lojas no ORDENA' }).getByRole('button', { name: 'Tentar de novo' }).click()
      await page.locator('main a[href="/qa-pizza-centro"]').waitFor()
      ok('erro: "Tentar de novo" carrega a lista', (await page.locator('main ul a[href^="/qa-"]').count()) === MANY.length && calls === 2)
    }
    if (mode === 'one') {
      ok('1 loja: um cartão destacado', (await page.locator('main ul a[href^="/qa-"]').count()) === 1)
      ok('1 loja: sem filtro de categoria nem busca', (await page.locator('[aria-label="Filtrar por categoria"]').count()) === 0 && (await page.locator('input[type="search"]').count()) === 0)
      const card = await page.locator('main a[href="/qa-pizza-centro"]').innerText()
      ok('1 loja: dados reais do cartão', ['QA Pizza Centro', 'Aberto agora', 'Pizzaria', 'Entrega e retirada', 'Centro · Curitiba – PR'].every((x) => card.includes(x)), card)
      ok('1 loja: contagem', (await main()).includes('1 loja · 1 aberta agora'))
    }
    if (mode === 'many' || mode === 'error') {
      const hrefs = await page.locator('main ul a[href^="/qa-"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))
      ok('várias: todas as lojas, abertas primeiro', hrefs.length === MANY.length && hrefs.indexOf('/qa-forno-norte') > 4 && hrefs.indexOf('/qa-cafe') > 4, hrefs.join(','))
      ok('várias: contagem real', (await main()).includes('7 lojas · 5 abertas agora'))
      const tiles = page.locator('[aria-label="Filtrar por categoria"] button')
      ok('categorias reais (Todas + 6)', (await tiles.count()) === 7)
      ok('categoria com contagem real', (await tiles.filter({ hasText: 'Pizzarias' }).innerText()).includes('2 lojas'))
      await tiles.filter({ hasText: 'Pizzarias' }).click()
      ok('filtro por categoria', (await page.locator('main ul a[href^="/qa-"]').count()) === 2 && (await tiles.filter({ hasText: 'Pizzarias' }).getAttribute('aria-pressed')) === 'true')
      await tiles.filter({ hasText: 'Pizzarias' }).click()
      ok('tocar de novo desfaz o filtro', (await page.locator('main ul a[href^="/qa-"]').count()) === MANY.length)
      const search = page.locator('input[type="search"]')
      ok('busca com fonte ≥ 16 px (sem zoom no iPhone)', parseFloat(await search.evaluate((e) => getComputedStyle(e).fontSize)) >= 16)
      await search.fill('agua verde')
      ok('busca sem acentos por bairro', (await page.locator('main ul a[href^="/qa-"]').count()) === 1 && (await page.locator('main ul a[href^="/qa-"]').getAttribute('href')) === '/qa-gelato')
      await search.fill('xyz inexistente')
      ok('busca sem resultado: aviso e limpar', (await main()).includes('Nenhuma loja com esse filtro'))
      await page.getByRole('button', { name: 'Limpar filtros' }).click()
      await page.waitForFunction((n) => document.querySelectorAll('main ul a').length === n, MANY.length, { timeout: 5000 }).catch(() => {})
      ok('limpar filtros volta a lista', (await page.locator('main ul a[href^="/qa-"]').count()) === MANY.length && (await search.inputValue()) === '', page.url() + ' ' + (await page.locator('main ul a[href^="/qa-"]').count()))
      const closed = await page.locator('main a[href="/qa-forno-norte"]').innerText()
      ok('loja fechada: "Fechado agora"', closed.includes('Fechado agora'))
      const noPlace = await page.locator('main a[href="/qa-outro"]').innerText()
      ok('sem cidade/tempo: nada inventado', !/Curitiba|min/.test(noPlace) && noPlace.includes('Outro'), noPlace)
      const pickup = await page.locator('main a[href="/qa-gelato"]').innerText()
      ok('só retirada: sem tempo de entrega', pickup.includes('Retirada no local') && !/\d+ ?min/.test(pickup), pickup)
    }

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

    if (mode === 'one') {
      await page.locator('header').getByRole('link', { name: 'Para lojistas' }).click()
      await page.waitForURL('**/#para-lojistas'); await page.waitForTimeout(300)
      ok('"Para lojistas" leva à seção do lojista na própria página', new URL(page.url()).pathname === '/' && await page.locator('#lojista-title').isVisible()
        && await page.locator('#lojista-title').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight }))
      await page.goto(BASE + '/para-lojistas'); await page.waitForURL('**/#para-lojistas'); await page.locator('#lojista-title').waitFor(); await page.waitForTimeout(300)
      ok('endereço antigo /para-lojistas cai na seção do lojista', new URL(page.url()).pathname === '/'
        && await page.locator('#lojista-title').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight }))
      await page.goto(BASE + '/'); await page.locator('main a[href="/qa-pizza-centro"]').waitFor()
      await page.locator('main a[href="/qa-pizza-centro"]').click()
      await page.waitForURL('**/qa-pizza-centro')
      ok('cartão leva ao cardápio da loja (/slug)', new URL(page.url()).pathname === '/qa-pizza-centro')
    }
    ok('sem erros de JS', errs.length === 0, errs.join(' | '))
    ok('nenhuma chamada fora do app e do Supabase simulado', external.length === 0, external.join(' | '))
    ok('nenhuma escrita (só list_public_stores)', writes.length === 0, writes.join(' | '))
    await ctx.close()
  }
}
await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
