// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/home.mjs <pasta-das-capturas>
// Página de categorias e lojas /lojas (Fase H.4) com o Supabase 100% SIMULADO no navegador (page.route): nenhuma chamada sai
// para o projeto real. As lojas abaixo são fixtures de teste e nunca vão para produção.
// Estados: vazio, 1 loja, várias (2 cidades), várias (1 cidade), filtro sem resultado e erro, em iPhone 13, iPad Mini e desktop.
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

const SAME_CITY = MANY.slice(0, 4)
const DEVICES = [
  ['iphone', devices['iPhone 13']],
  ['ipad', devices['iPad Mini']],
  ['desktop', { viewport: { width: 1440, height: 900 } }],
]
const FORBIDDEN = /avalia|★|estrelas|\d+(,\d+)? ?km\b|nota \d/i

const browser = await chromium.launch()
for (const [dev, desc] of DEVICES) {
  for (const mode of ['empty', 'one', 'many', 'samecity', 'error']) {
    console.log(`— ${dev} · ${mode}`)
    const ctx = await browser.newContext(desc)
    const page = await ctx.newPage()
    const errs = [], external = [], writes = []
    page.on('pageerror', (e) => errs.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()) })
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u)
      if (u.startsWith(SB) && !['GET', 'OPTIONS', 'HEAD'].includes(r.method()) && !/\/rpc\/list_public_stores$/.test(new URL(u).pathname)) writes.push(`${r.method()} ${u}`)
    })
    let calls = 0
    const data = mode === 'empty' ? [] : mode === 'one' ? ONE : mode === 'samecity' ? SAME_CITY : MANY
    await page.route(`${SB}/**`, async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
      if (p.startsWith('/storage/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      if (p.endsWith('/rpc/list_public_stores')) { calls++; return mode === 'error' && calls === 1 ? json({ message: 'falha simulada' }, 500) : json(data) }
      return json([])
    })
    const ready = async () => { await page.getByRole('heading', { level: 1 }).waitFor(); await page.waitForFunction(() => !document.querySelector('[aria-label="Carregando lojas"]'), null, { timeout: 15000 }) }
    const cards = () => page.locator('#resultados a[href^="/qa-"]')
    const hrefs = () => cards().evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    const res = () => page.locator('#resultados').innerText()
    const tiles = page.locator('[aria-label="Filtrar por categoria"] button')
    const chip = (n) => page.locator('[aria-label="Filtros rápidos"] button', { hasText: n })
    const q = () => new URL(page.url()).searchParams
    // A navegação do React Router roda em transição: espera a página parar de mudar depois de cada ação.
    const settle = async () => { let prev = ''; for (let i = 0; i < 30; i++) { await page.waitForTimeout(120); const cur = page.url() + (await page.locator('main').innerText()); if (cur === prev) return; prev = cur } }

    await page.goto(BASE + '/lojas'); await ready()
    ok('título da aba', (await page.title()) === 'Lojas no ORDENA — cardápios e pedidos online')
    ok('título principal', (await page.getByRole('heading', { level: 1 }).innerText()).includes('Lojas no ORDENA'))
    // Celular e tablet: destinos na barra inferior; computador: no cabeçalho (Fase H.5).
    const navArea = dev === 'desktop' ? page.locator('header') : page.locator('nav[aria-label="Navegação"]')
    ok('"Lojas" ativo na navegação', (await navArea.getByRole('link', { name: 'Lojas', exact: true }).getAttribute('aria-current')) === 'page')
    ok('"Para lojistas" no topo e no rodapé', await page.locator('header').getByRole('link', { name: 'Para lojistas' }).isVisible() && await page.locator('footer').getByRole('link', { name: 'Para lojistas' }).isVisible())

    if (dev === 'desktop') {
      await page.keyboard.press('Tab')
      ok('primeiro Tab: pular para a lista', (await page.evaluate(() => document.activeElement?.textContent)) === 'Ir para a lista de lojas')
      await page.keyboard.press('Tab')
      const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth}` })
      ok('foco visível', !outline.startsWith('none') && outline !== 'auto 0px', outline)
    }

    if (mode === 'empty') {
      ok('vazio: aviso honesto e convite ao lojista', (await res()).includes('As primeiras lojas estão chegando') && await page.getByRole('link', { name: 'Quero minha loja aqui' }).isVisible())
      ok('vazio: sem filtros', (await page.locator('input[type="search"], select, [aria-label="Filtros rápidos"]').count()) === 0)
    }
    if (mode === 'error') {
      ok('erro: mensagem', (await res()).includes('Não foi possível carregar as lojas'))
      await page.getByRole('button', { name: 'Tentar de novo' }).click()
      await cards().first().waitFor()
      ok('erro: "Tentar de novo" carrega a lista', (await cards().count()) === MANY.length && calls === 2)
    }
    if (mode === 'one') {
      ok('1 loja: cartão destacado, sem filtros', (await cards().count()) === 1 && (await page.locator('input[type="search"], select, [aria-label="Filtros rápidos"], [aria-label="Filtrar por categoria"]').count()) === 0)
      const card = await cards().first().innerText()
      ok('1 loja: só dados reais', ['QA Pizza Centro', 'Aberto agora', 'Pizzaria', '30–45 min', 'Entrega e retirada', 'Centro · Curitiba – PR'].every((x) => card.includes(x)), card)
      ok('1 loja: resumo', (await page.locator('main').innerText()).includes('1 loja · 1 aberta agora · 1 cidade'))
      await cards().first().click(); await page.waitForURL('**/qa-pizza-centro')
      ok('cartão leva ao cardápio (/slug)', new URL(page.url()).pathname === '/qa-pizza-centro')
      await page.goBack(); await ready()
    }
    if (mode === 'samecity') {
      ok('1 cidade: sem filtro de cidade', (await page.locator('select').count()) === 0)
      ok('1 cidade: categorias reais', (await tiles.count()) === 4 && (await tiles.filter({ hasText: 'Pizzarias' }).innerText()).includes('2 lojas'))
    }
    if (mode === 'many' || mode === 'error') {
      ok('resumo real', (await page.locator('main').innerText()).includes('7 lojas · 5 abertas agora · 2 cidades'))
      const h = await hrefs()
      ok('abertas primeiro, por nome', JSON.stringify(h) === JSON.stringify(['/qa-outro', '/qa-burger', '/qa-gelato', '/qa-pizza-centro', '/qa-restaurante', '/qa-cafe', '/qa-forno-norte']), h.join(','))
      ok('grupos "Abertas agora (5)" e "Fechadas agora (2)"', (await page.locator('#abertas').innerText()).includes('(5)') && (await page.locator('#fechadas').innerText()).includes('(2)'))
      ok('categorias reais com contagem exata', (await tiles.count()) === 7 && (await tiles.filter({ hasText: 'Pizzarias' }).innerText()).includes('2 lojas')
        && (await tiles.filter({ hasText: 'Outros' }).innerText()).includes('1 loja'))
      ok('filtros rápidos com contagem real', (await chip('Abertas agora').innerText()).includes('5') && (await chip('Entrega').innerText()).includes('6') && (await chip('Retirada').innerText()).includes('3'))
      const opts = await page.locator('select option').allInnerTexts()
      ok('cidades reais no filtro', JSON.stringify(opts) === JSON.stringify(['Todas as cidades', 'Curitiba – PR', 'Londrina – PR']), opts.join('|'))
      ok('campos com fonte ≥ 16 px', (await page.locator('input[type="search"], select').evaluateAll((es) => es.every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16))))

      await page.locator('select').selectOption('Londrina – PR'); await settle()
      ok('filtro por cidade', JSON.stringify(await hrefs()) === '["/qa-cafe"]' && q().get('cidade') === 'Londrina – PR')
      await page.locator('select').selectOption(''); await settle()
      await chip('Abertas agora').click(); await settle()
      ok('"Abertas agora"', (await cards().count()) === 5 && (await chip('Abertas agora').getAttribute('aria-pressed')) === 'true' && q().get('aberto') === '1'
        && (await cards().allInnerTexts()).every((t) => t.includes('Aberto agora')))
      ok('contagem dos rápidos respeita os outros filtros', (await chip('Retirada').innerText()).includes('3') && (await chip('Entrega').innerText()).includes('4'))
      await chip('Retirada').click(); await settle()
      ok('"Abertas" + "Retirada"', JSON.stringify(await hrefs()) === JSON.stringify(['/qa-gelato', '/qa-pizza-centro', '/qa-restaurante']))
      await tiles.filter({ hasText: 'Pizzarias' }).click(); await settle()
      ok('+ categoria Pizzarias', JSON.stringify(await hrefs()) === '["/qa-pizza-centro"]' && q().get('categoria') === 'pizzaria')
      await page.getByRole('button', { name: 'Limpar filtros' }).click(); await settle()
      ok('limpar filtros', (await cards().count()) === MANY.length && page.url().endsWith('/lojas'))
      await chip('Entrega').click(); await settle()
      ok('"Entrega" tira quem só retira', !(await hrefs()).includes('/qa-gelato') && (await cards().count()) === 6)
      await chip('Entrega').click(); await settle()

      const search = page.locator('input[type="search"]')
      for (const [t, exp] of [['agua verde', ['/qa-gelato']], ['HAMBURGUER', ['/qa-burger']], ['londrina', ['/qa-cafe']], ['açai', ['/qa-outro']], ['sorveteria', ['/qa-gelato']]]) {
        await search.fill(t); await settle()
        ok(`busca sem acento: "${t}"`, JSON.stringify(await hrefs()) === JSON.stringify(exp), (await hrefs()).join(','))
      }
      await search.fill('xyz inexistente'); await settle()
      ok('filtro sem resultado: aviso', (await res()).includes('Nenhuma loja com esses filtros') && (await res()).includes('Nenhuma loja encontrada'))
      if (OUT) await page.screenshot({ path: `${OUT}/lojas-${dev}-semresultado.png`, fullPage: true })
      await page.getByRole('button', { name: 'Limpar filtros' }).click(); await settle()
      ok('limpar volta tudo', (await cards().count()) === MANY.length && (await search.inputValue()) === '')

      for (const s of MANY) {
        const t = await page.locator(`#resultados a[href="/${s.slug}"]`).innerText()
        const exp = [s.name.slice(0, 12), s.is_open ? 'Aberto agora' : 'Fechado agora']
        if (s.city) exp.push(s.city); if (s.neighborhood) exp.push(s.neighborhood)
        const okFacts = exp.every((x) => t.includes(x)) && (s.city || !/Curitiba|Londrina/.test(t)) && (s.estimated_minutes && s.accepts_delivery ? /\d+–\d+ min/.test(t) : !/min\b/.test(t))
          && (s.accepts_delivery && s.accepts_pickup ? t.includes('Entrega e retirada') : s.accepts_delivery ? t.includes('Entrega') && !t.includes('retirada') : t.includes('Retirada no local'))
        ok(`cartão ${s.slug}: só dados do cadastro`, okFacts && !FORBIDDEN.test(t), t.replace(/\n/g, ' / '))
      }
      const logos = await page.locator('#resultados a[href="/qa-forno-norte"] img').count()
      ok('sem logo: inicial; sem capa: sem imagem', logos === 0 && (await page.locator('#resultados a[href="/qa-forno-norte"]').innerText()).startsWith('Q'))

      await page.goto(BASE + '/lojas?categoria=pizzaria&aberto=1'); await ready()
      ok('link com filtros', JSON.stringify(await hrefs()) === '["/qa-pizza-centro"]' && (await tiles.filter({ hasText: 'Pizzarias' }).getAttribute('aria-pressed')) === 'true')
      await page.goto(BASE + '/lojas?categoria=boate&cidade=Atlantida'); await ready()
      ok('filtro inexistente na URL é ignorado', (await cards().count()) === MANY.length)
      await page.goto(BASE + '/'); await page.getByRole('heading', { level: 1 }).waitFor()
      ok('home sem a lista de lojas', (await page.getByText('Lojas no ORDENA').count()) === 0)
      await page.locator('a[href="/lojas"]:visible').first().click(); await page.waitForURL('**/lojas'); await settle(); await ready()
      ok('da home, "Lojas" (barra inferior ou topo) leva a /lojas', (await cards().count()) === MANY.length)
    }

    ok('sem nota, avaliação ou distância', !FORBIDDEN.test(await page.locator('body').innerText()))
    ok('sem rolagem horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const small = await page.evaluate(() => [...document.querySelectorAll('a, button, input, select')].filter((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || e.classList.contains('sr-only')) return false
      return r.height < 44 || r.width < 44
    }).map((e) => `${e.tagName}:${(e.textContent || '').trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}`))
    ok('alvos de toque ≥ 44 px', small.length === 0, small.join(' | '))
    if (OUT) await page.screenshot({ path: `${OUT}/lojas-${dev}-${mode}.png`, fullPage: true })
    ok('sem erros de JS', errs.length === 0, errs.join(' | '))
    ok('nenhuma chamada fora do app e do Supabase simulado', external.length === 0, external.join(' | '))
    ok('nenhuma escrita (só list_public_stores)', writes.length === 0, writes.join(' | '))
    await ctx.close()
  }
}
await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
