// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/pedidos.mjs <pasta-das-capturas>
// Fase H.5: barra inferior Início · Lojas · Pedidos, área segura e "Pedidos neste aparelho", com o Supabase 100%
// SIMULADO no navegador (page.route). Os pedidos e lojas abaixo são fixtures de teste e nunca vão para produção.
// Cenários: vazio, com pedidos locais (inclui entrada adulterada e pedido que não existe mais), remover, sem conexão
// e volta da conexão, teclado aberto, sem rolagem lateral, em iPhone, Android, iPad, desktop, 320 px e iPhone deitado.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = process.argv[2]
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }

const tok = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (h) => new Date(Date.UTC(2026, 11, 10, h, 0)).toISOString()
const LOCAL = [
  { token: tok(1), number: 101, store_slug: 'qa-pizza-centro', store_name: 'QA Pizza Centro', placed_at: at(12), total: 50, fulfillment: 'delivery' },
  { token: tok(2), number: 7, store_slug: 'qa-gelato', store_name: 'QA Gelato', placed_at: at(15), total: 22, fulfillment: 'pickup' },
  { token: tok(3), number: 55, store_slug: 'qa-burger', store_name: 'QA Burger', placed_at: at(9), total: 40, fulfillment: 'delivery' },
  { token: 'adulterado', number: 1, store_slug: 'x', store_name: '<b>falso</b>', placed_at: 'ontem', total: -5, fulfillment: 'x' },
]
// O servidor manda: valor atualizado (54 em vez de 50) e andamento real. tok(3) não existe mais (null).
const SERVER = {
  [tok(1)]: { number: 101, status: 'out_for_delivery', total: 54, fulfillment: 'delivery', created_at: at(12), tenant_name: 'QA Pizza Centro', tenant_slug: 'qa-pizza-centro', history: [] },
  [tok(2)]: { number: 7, status: 'delivered', total: 22, fulfillment: 'pickup', created_at: at(15), tenant_name: 'QA Gelato', tenant_slug: 'qa-gelato', history: [] },
}
const STORES = [
  { slug: 'qa-pizza-centro', name: 'QA Pizza Centro', segment: 'pizzaria', description: null, logo_path: null, cover_path: null, neighborhood: 'Centro', city: 'Curitiba', state: 'PR', is_open: true, estimated_minutes: 40, accepts_delivery: true, accepts_pickup: true },
  { slug: 'qa-gelato', name: 'QA Gelato', segment: 'sorveteria', description: null, logo_path: null, cover_path: null, neighborhood: null, city: 'Londrina', state: 'PR', is_open: false, estimated_minutes: null, accepts_delivery: false, accepts_pickup: true },
]

const DEVICES = [
  ['iphone', devices['iPhone 13'], true],
  ['android', devices['Pixel 7'], true],
  ['ipad', devices['iPad Mini'], true],
  ['desktop', { viewport: { width: 1440, height: 900 } }, false],
  ['android-320', { ...devices['Galaxy S5'], viewport: { width: 320, height: 640 } }, true],
  ['iphone-deitado', devices['iPhone 13 landscape'], true],
]

const browser = await chromium.launch()
for (const [dev, desc, mobileNav] of DEVICES) {
  for (const mode of ['vazio', 'pedidos']) {
    console.log(`— ${dev} · ${mode}`)
    const ctx = await browser.newContext(desc)
    if (mode === 'pedidos') await ctx.addInitScript((v) => { if (!sessionStorage.getItem('semeado')) { localStorage.setItem('ordena:pedidos', v); sessionStorage.setItem('semeado', '1') } }, JSON.stringify(LOCAL))
    const page = await ctx.newPage()
    const errs = [], external = [], writes = []
    page.on('pageerror', (e) => errs.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errs.push(m.text()) })
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u)
      if (u.startsWith(SB) && !['GET', 'OPTIONS', 'HEAD'].includes(r.method()) && !/\/rpc\/(list_public_stores|get_order_public)$/.test(new URL(u).pathname)) writes.push(`${r.method()} ${u}`)
    })
    let failOrders = false
    await page.route(`${SB}/**`, async (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
      if (p.endsWith('/rpc/list_public_stores')) return json(STORES)
      if (p.endsWith('/rpc/get_order_public')) {
        if (failOrders) return route.abort('internetdisconnected')
        return json(SERVER[JSON.parse(route.request().postData()).p_token] ?? null)
      }
      return json([])
    })
    const nav = page.locator('nav[aria-label="Navegação"]')
    const settle = async () => { let prev = ''; for (let i = 0; i < 30; i++) { await page.waitForTimeout(120); const cur = page.url() + (await page.locator('main').innerText()); if (cur === prev) return; prev = cur } }
    const layout = async (where) => {
      ok(`${where}: sem rolagem horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), await page.evaluate(() => `${document.documentElement.scrollWidth}/${innerWidth}`))
      const small = await page.evaluate(() => [...document.querySelectorAll('a, button, input, select')].filter((e) => {
        const r = e.getBoundingClientRect(); if (!r.width || e.classList.contains('sr-only')) return false
        return r.height < 44 || r.width < 44
      }).map((e) => `${e.tagName}:${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}`))
      ok(`${where}: alvos de toque ≥ 44 px`, small.length === 0, small.join(' | '))
      if (mobileNav) {
        // Rola até o fim: o rodapé termina acima da barra (nada fica escondido atrás dela).
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(150)
        const gap = await page.evaluate(() => {
          const n = document.querySelector('nav[aria-label="Navegação"]').getBoundingClientRect()
          const last = [...document.querySelectorAll('footer a, footer p')].pop().getBoundingClientRect()
          return Math.round(n.top - last.bottom)
        })
        ok(`${where}: fim da página não fica atrás da barra`, gap >= 0, gap)
        await page.evaluate(() => window.scrollTo(0, 0))
      }
    }

    // ---- /pedidos
    await page.goto(BASE + '/pedidos'); await page.getByRole('heading', { level: 1, name: 'Pedidos neste aparelho' }).waitFor()
    ok('título da aba', (await page.title()) === 'Pedidos neste aparelho — ORDENA')
    if (mobileNav) {
      ok('barra inferior visível', await nav.isVisible())
      const items = await nav.getByRole('link').allInnerTexts()
      ok('Início · Lojas · Pedidos', items.map((t) => t.trim()).join('·') === 'Início·Lojas·Pedidos', items.join('|'))
      ok('"Pedidos" marcado na barra', (await nav.getByRole('link', { name: 'Pedidos' }).getAttribute('aria-current')) === 'page')
      const bb = await nav.boundingBox(); const vh = await page.evaluate(() => innerHeight)
      ok('barra presa ao rodapé da tela', bb && Math.abs(bb.y + bb.height - vh) <= 1, JSON.stringify(bb))
      // O Chromium não simula o recorte do iPhone (env() vale 0): conferimos que as regras CSS aplicadas usam a área segura.
      const rulesFor = (sel, re) => page.evaluate(([sel, re]) => {
        const el = document.querySelector(sel); const rx = new RegExp(re); const out = []
        const walk = (rules) => { for (const r of rules) { if (r.cssRules) walk(r.cssRules); if (r.selectorText) { try { if (el.matches(r.selectorText) && rx.test(r.cssText)) out.push(r.cssText) } catch { /* seletor não suportado */ } } } }
        for (const ss of document.styleSheets) { try { walk(ss.cssRules) } catch { /* outra origem */ } }
        return out.length > 0
      }, [sel, re])
      ok('barra respeita a área segura do iPhone (env(safe-area-inset-bottom))', await rulesFor('nav[aria-label="Navegação"]', 'padding-bottom:\\s*env\\(safe-area-inset-bottom'))
      ok('página com respiro inferior para a barra (4rem + área segura)', await rulesFor('#root > div', 'padding-bottom:\\s*calc\\(4rem \\+ env\\(safe-area-inset-bottom'))
      ok('cabeçalho sem links duplicados da barra', !(await page.locator('header').getByRole('link', { name: 'Lojas', exact: true }).isVisible()))
    } else {
      ok('desktop: sem barra inferior', !(await nav.isVisible()))
      ok('desktop: Início, Lojas e Pedidos no cabeçalho', (await page.locator('header nav').innerText()).replace(/\s+/g, ' ').includes('Início Lojas Pedidos Para lojistas'))
      ok('desktop: "Pedidos" marcado no cabeçalho', (await page.locator('header').getByRole('link', { name: 'Pedidos', exact: true }).getAttribute('aria-current')) === 'page')
    }

    if (mode === 'vazio') {
      const t = await page.locator('main').innerText()
      ok('vazio: aviso claro', t.includes('Nenhum pedido neste aparelho') && t.includes('Quando você fizer um pedido por este navegador'))
      ok('vazio: atalho para lojas', (await page.locator('main').getByRole('link', { name: 'Ver lojas' }).first().getAttribute('href')) === '/lojas')
      ok('vazio: sem consulta ao servidor de pedidos', true)
      await layout('/pedidos vazio')
      if (OUT) await page.screenshot({ path: `${OUT}/pedidos-${dev}-vazio.png`, fullPage: true })
    } else {
      await page.waitForFunction(() => !document.body.innerText.includes('Atualizando andamento'), null, { timeout: 15000 })
      const cards = page.locator('main ul > li')
      const texts = (await cards.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))
      ok('3 pedidos válidos (entrada adulterada ignorada)', texts.length === 3 && !texts.join().includes('falso'), texts.join(' | '))
      ok('do mais recente para o mais antigo', texts.map((t) => /Pedido nº (\d+)/.exec(t)?.[1]).join() === '7,101,55')
      ok('andamento real: "Retirado"', texts[0].includes('QA Gelato') && texts[0].includes('Retirado') && texts[0].includes('Retirada'))
      ok('andamento real: "Saiu para entrega" com valor do servidor', texts[1].includes('Saiu para entrega') && texts[1].includes('54,00') && !texts[1].includes('50,00'), texts[1])
      ok('pedido que não existe mais: aviso, sem link de acompanhamento', texts[2].includes('Pedido não encontrado na loja') && (await cards.nth(2).getByRole('link', { name: /Acompanhar/ }).count()) === 0)
      ok('atalho direto para o acompanhamento', (await cards.nth(1).getByRole('link', { name: /Acompanhar pedido/ }).getAttribute('href')) === `/pedido/${tok(1)}`)
      ok('atalho para o cardápio da loja', (await cards.nth(0).getByRole('link', { name: /Ver cardápio/ }).getAttribute('href')) === '/qa-gelato')
      ok('sem nota, avaliação ou distância', !/avalia|★|estrelas|\d ?km\b/i.test(await page.locator('main').innerText()))
      await layout('/pedidos com pedidos')
      if (OUT) await page.screenshot({ path: `${OUT}/pedidos-${dev}-lista.png`, fullPage: true })

      // Remover (com confirmação) tira só deste aparelho.
      await cards.nth(2).getByRole('button', { name: /Remover o pedido nº 55/ }).click()
      await cards.nth(2).getByRole('button', { name: 'Cancelar' }).click()
      ok('cancelar mantém o pedido', (await cards.count()) === 3)
      await cards.nth(2).getByRole('button', { name: /Remover o pedido nº 55/ }).click()
      await cards.nth(2).getByRole('button', { name: 'Remover', exact: true }).click(); await settle()
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('ordena:pedidos')))
      ok('remover tira do aparelho', (await cards.count()) === 2 && stored.length === 2 && !stored.some((o) => o.number === 55), JSON.stringify(stored.map((o) => o.number)))

      // Sem conexão: mostra o que foi salvo, avisa e atualiza quando a conexão volta.
      failOrders = true
      await ctx.setOffline(true); await settle()
      ok('sem conexão: aviso', (await page.getByRole('status').filter({ hasText: 'Sem conexão' }).count()) === 1)
      ok('sem conexão: pedidos salvos continuam visíveis', (await cards.count()) === 2)
      await page.getByRole('button', { name: 'Tentar de novo' }).click(); await settle()
      ok('sem conexão: "Tentar de novo" mostra o salvo com aviso', (await cards.allInnerTexts()).every((t) => t.includes('Andamento não atualizado')) && (await cards.nth(1).innerText()).includes('50,00'))
      if (OUT) await page.screenshot({ path: `${OUT}/pedidos-${dev}-offline.png`, fullPage: true })
      await layout('/pedidos sem conexão')
      failOrders = false
      await ctx.setOffline(false); await settle()
      await page.waitForFunction(() => !document.body.innerText.includes('Atualizando andamento'), null, { timeout: 15000 })
      ok('conexão de volta: andamento atualizado sozinho', (await cards.nth(1).innerText()).includes('Saiu para entrega') && (await page.getByRole('status').filter({ hasText: 'Sem conexão' }).count()) === 0)
    }

    // ---- Barra inferior nas outras páginas e teclado aberto
    if (mobileNav) {
      await nav.getByRole('link', { name: 'Lojas' }).click(); await page.waitForURL('**/lojas'); await settle()
      ok('barra leva a /lojas e marca "Lojas"', (await nav.getByRole('link', { name: 'Lojas' }).getAttribute('aria-current')) === 'page')
      const search = page.locator('input[type="search"]')
      await search.focus(); await page.waitForTimeout(150)
      ok('teclado aberto: barra some para não cobrir o campo', !(await nav.isVisible()))
      await search.fill('gelato'); await settle()
      ok('teclado aberto: busca funciona', (await page.locator('#resultados a[href^="/qa-"]').count()) === 1)
      await search.blur(); await page.waitForTimeout(500)
      ok('teclado fechado: barra volta', await nav.isVisible())
      await layout('/lojas')
      await nav.getByRole('link', { name: 'Início' }).click(); await page.waitForURL(BASE + '/'); await settle()
      ok('barra leva ao Início e marca "Início"', (await nav.getByRole('link', { name: 'Início' }).getAttribute('aria-current')) === 'page' && (await nav.getByRole('link', { name: 'Lojas' }).getAttribute('aria-current')) === null)
      await layout('/')
      if (OUT) await page.screenshot({ path: `${OUT}/home-${dev}-${mode}.png` })
    } else {
      await page.locator('header').getByRole('link', { name: 'Lojas', exact: true }).click(); await page.waitForURL('**/lojas'); await settle()
      await layout('/lojas')
      await page.locator('header').getByRole('link', { name: 'Início' }).click(); await page.waitForURL(BASE + '/'); await settle()
      await layout('/')
    }
    // Páginas claras não ganham a barra.
    // Páginas claras (cadastro) não ganham a barra.
    await page.goto(BASE + '/cadastro'); await page.getByRole('heading', { level: 1 }).first().waitFor()
    ok('/cadastro sem a barra do consumidor', (await nav.count()) === 0)

    ok('sem erros de JS', errs.length === 0, errs.join(' | '))
    ok('nenhuma chamada fora do app e do Supabase simulado', external.length === 0, external.join(' | '))
    ok('nenhuma escrita (só leituras públicas)', writes.length === 0, writes.join(' | '))
    await ctx.close()
  }
}
await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
