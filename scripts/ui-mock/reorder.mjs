// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/reorder.mjs <pasta-das-capturas>
// "Pedir de novo" e "Suas lojas" com o Supabase 100% SIMULADO no navegador (page.route): nenhuma chamada sai para o
// projeto real e nada é enviado a loja nenhuma. Loja, produtos e pedidos abaixo são fixtures de teste (prefixo qa-).
// Cenários: cardápio igual, preço mudou, item saiu, esgotou, opção obrigatória mudou, opção opcional saiu, dados
// adulterados no armazenamento local, token de outra loja, carrinho já com itens, loja fechada e aparelho sem histórico.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = process.argv[2]
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const flat = (s) => s.replace(/\s/g, '')

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = { pizza: id(1), refri: id(2), pudim: id(3), sumiu: id(4), combo: id(10), gBorda: id(20), gExtra: id(21), catu: id(30), ched: id(31), bacon: id(32), velha: id(33) }
const TOK = { a1: id(901), a2: id(902), a3: id(903), b1: id(904), bad: id(905) }

const store = (open = true) => ({
  tenant: { id: id(500), slug: 'qa-pizzaria', name: 'QA Pizzaria', whatsapp_enabled: false, is_test: true },
  settings: { description: null, logo_path: null, cover_path: null, primary_color: '#EA580C', address_line: null, neighborhood: 'Centro', city: 'Curitiba',
    accepts_delivery: true, accepts_pickup: true, min_order_value: 0, default_delivery_fee: 0, estimated_minutes: 40, payment_methods: ['pix'], opening_hours: {}, segment: 'pizzaria' },
  is_open: open,
  features: { coupons: false, combos: true, promotions: false },
  categories: [{ id: id(40), name: 'Pizzas' }],
  products: [
    { id: T.pizza, category_id: id(40), name: 'Pizza Calabresa', description: null, price: 40, final_price: 42, image_path: null, is_featured: false, out_of_stock: false,
      addon_groups: [
        { id: T.gBorda, name: 'Borda', min_select: 1, max_select: 1, addons: [{ id: T.catu, name: 'Catupiry', price: 8 }, { id: T.ched, name: 'Cheddar', price: 6 }] },
        { id: T.gExtra, name: 'Extras', min_select: 0, max_select: 2, addons: [{ id: T.bacon, name: 'Bacon', price: 5 }] },
      ] },
    { id: T.refri, category_id: id(40), name: 'Refrigerante lata', description: null, price: 6, final_price: 6, image_path: null, is_featured: false, out_of_stock: false, addon_groups: [] },
    { id: T.pudim, category_id: id(40), name: 'Pudim', description: null, price: 12, final_price: 12, image_path: null, is_featured: false, out_of_stock: true, addon_groups: [] },
  ],
  combos: [{ id: T.combo, name: 'Combo Família', description: null, price: 99.9, image_path: null, items: null }],
  delivery_zones: [], best_sellers: [],
})

const L = (o) => ({ addon_ids: [], addon_names: [], notes: '', quantity: 1, ...o })
const ORDERS = [
  // loja A: pedido mais recente sem itens (anterior a este recurso) e dois com itens
  { token: TOK.a3, number: 12, store_slug: 'qa-pizzaria', store_name: 'QA Pizzaria', placed_at: '2026-12-10T20:00:00Z', total: 30, fulfillment: 'pickup' },
  { token: TOK.a2, number: 11, store_slug: 'qa-pizzaria', store_name: 'QA Pizzaria', placed_at: '2026-12-09T20:00:00Z', total: 136.9, fulfillment: 'pickup', items: [
    L({ product_id: T.pizza, name: 'Pizza Calabresa', unit: 53, quantity: 2, addon_ids: [T.catu, T.bacon], addon_names: ['Catupiry', 'Bacon'], notes: 'sem cebola' }), // preço subiu (40→42)
    L({ product_id: T.sumiu, name: 'Calzone', unit: 30 }),                                    // saiu do cardápio
    L({ product_id: T.pudim, name: 'Pudim', unit: 12 }),                                      // esgotado
    L({ product_id: T.pizza, name: 'Pizza Calabresa', unit: 45, addon_ids: [T.velha], addon_names: ['Borda antiga'] }), // obrigatória mudou
    L({ product_id: T.pizza, name: 'Pizza Calabresa', unit: 57, addon_ids: [T.ched, id(34)], addon_names: ['Cheddar', 'Cebola extra'] }), // opcional saiu
    L({ combo_id: T.combo, name: 'Combo Família', unit: 99.9 }),
  ] },
  { token: TOK.a1, number: 10, store_slug: 'qa-pizzaria', store_name: 'QA Pizzaria', placed_at: '2026-12-08T20:00:00Z', total: 18, fulfillment: 'pickup', items: [
    L({ product_id: T.refri, name: 'Refrigerante lata', unit: 6, quantity: 3 }),
  ] },
  // loja B: itens adulterados à mão no aparelho
  { token: TOK.b1, number: 5, store_slug: 'qa-lanches', store_name: 'QA Lanches', placed_at: '2026-12-07T20:00:00Z', total: 20, fulfillment: 'pickup',
    items: [{ product_id: '<img src=x onerror=alert(1)>', name: 'x', unit: -5, quantity: 1e9, addon_ids: 'a' }] },
  // entrada inteira inválida: ignorada
  { token: 'nao-e-token', number: -1, store_slug: 'Bad Slug', store_name: '', placed_at: 'ontem', total: 'x', fulfillment: 'pickup' },
]

const DEVICES = [['iphone', devices['iPhone 13']], ['android-320', { ...devices['Pixel 7'], viewport: { width: 320, height: 640 } }], ['desktop', { viewport: { width: 1440, height: 900 } }]]

const browser = await chromium.launch()
for (const [dev, desc] of DEVICES) {
  console.log(`— ${dev}`)
  async function open({ orders = ORDERS, cart = null, openStore = true } = {}) {
    const ctx = await browser.newContext(desc)
    await ctx.addInitScript(([o, c]) => {
      if (sessionStorage.getItem('qa-init')) return
      sessionStorage.setItem('qa-init', '1')
      if (o) localStorage.setItem('ordena:pedidos', JSON.stringify(o))
      if (c) localStorage.setItem('ordena:cart:qa-pizzaria', JSON.stringify(c))
    }, [orders, cart])
    const page = await ctx.newPage()
    const errs = [], external = [], writes = []
    page.on('pageerror', (e) => errs.push(e.message))
    page.on('dialog', (d) => { errs.push('alert: ' + d.message()); void d.dismiss() })
    page.on('request', (r) => {
      const u = r.url()
      if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u)
      if (u.startsWith(SB) && !['GET', 'OPTIONS', 'HEAD'].includes(r.method()) && !/\/rpc\/(get_storefront|get_order_public|quote_order)$/.test(new URL(u).pathname)) writes.push(`${r.method()} ${u}`)
    })
    await page.route(`${SB}/**`, (route) => {
      const p = new URL(route.request().url()).pathname
      const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
      if (p.endsWith('/rpc/get_storefront')) return json(store(openStore))
      if (p.endsWith('/rpc/get_order_public')) return json(null)
      if (p.endsWith('/rpc/quote_order')) return json({ subtotal: 0, delivery_fee: 0, discount: 0, total: 0 })
      return json([])
    })
    return { ctx, page, errs, external, writes }
  }
  // alvos novos deste recurso: "Suas lojas", botões de /pedidos e o resumo (o "Fechar" de 40 px é o padrão do modal claro)
  const layout = async (page, n) => {
    ok(`${n}: sem rolagem horizontal`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const small = await page.evaluate(() => [...document.querySelectorAll('#suas-lojas a, main ul > li a, main ul > li button, [role="dialog"] a, [role="dialog"] button')].filter((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || e.closest('.sr-only') || e.getAttribute('aria-label') === 'Fechar') return false
      return Math.round(r.height) < 44 || Math.round(r.width) < 44
    }).map((e) => `${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 25)} ${Math.round(e.getBoundingClientRect().width)}×${Math.round(e.getBoundingClientRect().height)}`))
    // regra do Design System: 44 px em tela de toque (pointer-coarse); com mouse o padrão é mais compacto
    if (desc.hasTouch) ok(`${n}: alvos de toque ≥ 44 px`, small.length === 0, small.join(' | '))
  }
  const finish = async (s, n) => {
    ok(`${n}: sem erros de JS (nem script injetado)`, s.errs.length === 0, s.errs.join(' | '))
    ok(`${n}: nenhuma chamada externa`, s.external.length === 0, s.external.join(' | '))
    ok(`${n}: nenhuma escrita no servidor`, s.writes.length === 0, s.writes.join(' | '))
    await s.ctx.close()
  }

  // 1. Aparelho sem histórico: a inicial não mostra "Suas lojas"
  {
    const s = await open({ orders: null })
    await s.page.goto(BASE + '/'); await s.page.getByRole('heading', { level: 1 }).waitFor(); await s.page.locator('#planos').waitFor()
    ok('sem histórico: sem "Suas lojas"', (await s.page.locator('#suas-lojas').count()) === 0)
    await finish(s, 'sem histórico')
  }

  // 2. Inicial com histórico: lojas do aparelho, da mais recente, com "Pedir de novo" no último pedido com itens
  {
    const s = await open()
    const { page } = s
    await page.goto(BASE + '/'); await page.getByRole('heading', { name: 'Suas lojas' }).waitFor()
    const cards = page.locator('#suas-lojas li')
    const t = await cards.allInnerTexts()
    ok('"Suas lojas": 2 lojas válidas, a mais recente primeiro', t.length === 2 && t[0].includes('QA Pizzaria') && t[1].includes('QA Lanches'), t.join(' | '))
    ok('contagem e data do último pedido', t[0].includes('3 pedidos') && t[0].includes('Último pedido em 10/12/2026'), t[0])
    ok('"Pedir de novo" usa o último pedido COM itens', (await cards.nth(0).getByRole('link', { name: /Pedir de novo/ }).getAttribute('href')) === `/qa-pizzaria?repetir=${TOK.a2}`)
    ok('loja com itens adulterados: só "Ver cardápio"', (await cards.nth(1).getByRole('link', { name: /Pedir de novo/ }).count()) === 0
      && (await cards.nth(1).getByRole('link', { name: /Ver cardápio/ }).getAttribute('href')) === '/qa-lanches')
    ok('sem logo inventado (inicial da loja)', (await page.locator('#suas-lojas img').count()) === 0)
    ok('"Seus pedidos" leva a /pedidos', (await page.locator('#suas-lojas').getByRole('link', { name: 'Seus pedidos' }).getAttribute('href')) === '/pedidos')
    await layout(page, 'inicial')
    if (OUT) await page.locator('#suas-lojas').screenshot({ path: `${OUT}/reorder-${dev}-suas-lojas.png` })

    // 3. /pedidos: "Pedir de novo" só nos pedidos com itens
    await page.goto(BASE + '/pedidos'); await page.getByText('Pedido nº 12').waitFor()
    const again = await page.getByRole('link', { name: /^Pedir de novo o pedido nº/ }).evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    ok('/pedidos: "Pedir de novo" nos 2 pedidos com itens', JSON.stringify(again) === JSON.stringify([`/qa-pizzaria?repetir=${TOK.a2}`, `/qa-pizzaria?repetir=${TOK.a1}`]), JSON.stringify(again))
    ok('/pedidos: entrada inválida não aparece', (await page.locator('main ul > li').count()) === 4)
    await layout(page, '/pedidos')

    // 4. Pedido com mudanças: resumo honesto
    await page.getByRole('link', { name: 'Pedir de novo o pedido nº 11 de QA Pizzaria' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByText('Pedir de novo: pedido nº 11').waitFor()
    const d = await dlg.innerText()
    ok('entra só o que existe, com o preço de hoje', d.includes('2x Pizza Calabresa') && flat(d).includes(flat(brl(55 * 2))) && d.includes('Catupiry, Bacon') && d.includes('Obs.: sem cebola')
      && d.includes('1x Combo Família') && flat(d).includes(flat(brl(48))), d)
    ok('avisa a mudança de preço', d.includes(`Pizza Calabresa mudou de preço: ${brl(53)} → ${brl(55)}`), d)
    ok('avisa o que saiu do cardápio', d.includes('Calzone saiu do cardápio'))
    ok('avisa o esgotado', d.includes('Pudim está esgotado agora'))
    ok('avisa opção obrigatória que mudou', d.includes('Pizza Calabresa: as opções mudaram, escolha de novo no cardápio'))
    ok('avisa opção opcional que saiu', d.includes('"Cebola extra" não está mais disponível e ficou de fora'))
    ok('total dos itens com o preço de hoje', flat(d).includes(flat(`Itens${brl(110 + 48 + 99.9)}`)), d)
    ok('endereço sem ?repetir (recarregar não repete)', !page.url().includes('repetir'))
    await layout(page, 'resumo')
    if (OUT) { await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/reorder-${dev}-resumo.png` }) } // depois da animação de abertura
    await dlg.getByRole('button', { name: 'Colocar no carrinho' }).click()
    await dlg.getByText(/Seu pedido|Carrinho|Registrar pedido/).first().waitFor()
    const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('ordena:cart:qa-pizzaria') ?? '[]'))
    ok('carrinho: 3 linhas com o preço de hoje', cart.length === 3 && cart.map((c) => `${c.quantity}x${c.name}@${c.unit}`).join() === '2xPizza Calabresa@55,1xPizza Calabresa@48,1xCombo Família@99.9', JSON.stringify(cart.map((c) => [c.quantity, c.name, c.unit])))
    await page.reload(); await page.getByRole('heading', { level: 1 }).waitFor()
    ok('recarregar não abre o resumo de novo', (await page.getByRole('dialog').count()) === 0)
    await finish(s, 'pedido com mudanças')
  }

  // 5. Carrinho já com itens e loja fechada: soma, sem apagar, e avisa
  {
    const s = await open({ openStore: false, cart: [{ key: `${T.refri}|`, product_id: T.refri, name: 'Refrigerante lata', unit: 6, quantity: 2, addon_ids: [], addon_names: [], notes: '' }] })
    const { page } = s
    await page.goto(`${BASE}/qa-pizzaria?repetir=${TOK.a1}`)
    const dlg = page.getByRole('dialog'); await dlg.getByText('Pedir de novo: pedido nº 10').waitFor()
    const d = await dlg.innerText()
    ok('sem mudanças: sem avisos', !d.includes('O que mudou'))
    ok('avisa que soma ao carrinho', d.includes('Os itens serão somados ao que já está no seu carrinho'))
    ok('avisa loja fechada', d.includes('A loja está fechada agora'))
    await dlg.getByRole('button', { name: 'Colocar no carrinho' }).click()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('ordena:cart:qa-pizzaria') ?? '[]')[0]?.quantity === 5)
    ok('mesma linha soma a quantidade (2 + 3)', true)
    await finish(s, 'carrinho e loja fechada')
  }

  // 6. "Agora não" não mexe no carrinho; token de outra loja e itens adulterados não montam nada
  {
    const s = await open()
    const { page } = s
    await page.goto(`${BASE}/qa-pizzaria?repetir=${TOK.a1}`)
    const dlg = page.getByRole('dialog'); await dlg.getByText('Pedir de novo: pedido nº 10').waitFor()
    await dlg.getByRole('button', { name: 'Agora não' }).click()
    ok('"Agora não": carrinho intacto', (await page.evaluate(() => JSON.parse(localStorage.getItem('ordena:cart:qa-pizzaria') ?? '[]').length)) === 0)
    await page.goto(`${BASE}/qa-pizzaria?repetir=${TOK.b1}`)
    await dlg.getByText('Não encontramos os itens desse pedido neste aparelho').waitFor()
    ok('token de outra loja: não monta nada', (await page.evaluate(() => JSON.parse(localStorage.getItem('ordena:cart:qa-pizzaria') ?? '[]').length)) === 0)
    await dlg.getByRole('button', { name: 'Ver cardápio' }).click()
    await page.goto(`${BASE}/qa-pizzaria?repetir=${TOK.bad}`)
    await dlg.getByText('Não encontramos os itens desse pedido neste aparelho').waitFor()
    ok('token desconhecido: aviso honesto', true)
    await finish(s, 'tokens inválidos')
  }
}
await browser.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
