// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/inicio.mjs <pasta-das-capturas>
// Supabase 100% simulado no navegador (page.route + routeWebSocket): nenhuma chamada ao projeto real, nenhum dado real.
// Verificação visual/funcional do redesign do Início: celular Android (operação) e computador (gestão),
// com pedidos e com o dia zerado.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE ?? 'http://localhost:4173'
const OUT = process.argv[2]
const TID = '11111111-1111-4111-8111-111111111111'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'qa@t.local', user_metadata: {}, app_metadata: {} } }

const iso = (d) => d.toISOString().slice(0, 10)
const day = (n) => { const d = new Date(); d.setUTCHours(12); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString()
const PERMS = ['dashboard.view', 'orders.view', 'orders.create', 'orders.confirm', 'kitchen.view', 'products.view', 'reports.view',
  'settings.view', 'subscription.view', 'deliveries.view', 'tables.view']
const FEATURES = ['order_management', 'delivery_management', 'product_management']
const ent = [...FEATURES.map((k) => ({ feature_key: k, kind: 'feature', enabled: true, limit_value: null, config: {}, source: 'plan', used: 0 })),
  { feature_key: 'max_products', kind: 'limit', enabled: true, limit_value: 100, config: {}, source: 'plan', used: 42 },
  { feature_key: 'max_categories', kind: 'limit', enabled: true, limit_value: 20, config: {}, source: 'plan', used: 8 },
  { feature_key: 'max_employees', kind: 'limit', enabled: true, limit_value: 5, config: {}, source: 'plan', used: 4 }]
const catalog = [{ key: 'max_products', kind: 'limit', name: 'Produtos', description: null, module: 'x', sort_order: 1 },
  { key: 'max_categories', kind: 'limit', name: 'Categorias', description: null, module: 'x', sort_order: 2 },
  { key: 'max_employees', kind: 'limit', name: 'Funcionários', description: null, module: 'x', sort_order: 3 }]
const permFeature = [{ key: 'orders.view', feature_key: 'order_management' }, { key: 'orders.create', feature_key: 'order_management' },
  { key: 'kitchen.view', feature_key: 'order_management' }, { key: 'products.view', feature_key: 'product_management' }]

const SCEN = {
  busy: {
    summary: { today_orders: 18, today_sales: 1286.4, today_received: 1032.9, pending_orders: 3, in_progress: 5, is_open: true,
      last_7_days: [[-6, 14, 980], [-5, 11, 812.5], [-4, 16, 1104], [-3, 9, 640], [-2, 21, 1530.2], [-1, 15, 1080], [0, 18, 1286.4]]
        .map(([n, o, s]) => ({ day: day(n), orders: o, sales: s })) },
    open: [
      { id: 'o1', number: 1041, status: 'pending', fulfillment: 'delivery', zone_id: null, created_at: ago(12) },
      { id: 'o2', number: 1042, status: 'pending', fulfillment: 'pickup', zone_id: null, created_at: ago(6) },
      { id: 'o3', number: 1043, status: 'pending', fulfillment: 'delivery', zone_id: null, created_at: ago(2) },
      { id: 'o4', number: 1036, status: 'preparing', fulfillment: 'delivery', zone_id: null, created_at: ago(55) },
      { id: 'o5', number: 1038, status: 'confirmed', fulfillment: 'dine_in', zone_id: null, created_at: ago(20) },
      { id: 'o6', number: 1039, status: 'ready', fulfillment: 'pickup', zone_id: null, created_at: ago(25) },
      { id: 'o7', number: 1035, status: 'out_for_delivery', fulfillment: 'delivery', zone_id: null, created_at: ago(35) },
    ],
    recent: [
      { id: 'o3', number: 1043, status: 'pending', total: 74.9, fulfillment: 'delivery', created_at: ago(2), customer_name: 'Mariana Souza' },
      { id: 'o2', number: 1042, status: 'pending', total: 42, fulfillment: 'pickup', created_at: ago(6), customer_name: 'Pedro Alves' },
      { id: 'o1', number: 1041, status: 'pending', total: 118.5, fulfillment: 'delivery', created_at: ago(12), customer_name: 'Ana Lima' },
      { id: 'o6', number: 1039, status: 'ready', total: 56, fulfillment: 'pickup', created_at: ago(25), customer_name: 'João Pereira' },
      { id: 'o5', number: 1038, status: 'confirmed', total: 89.9, fulfillment: 'dine_in', created_at: ago(20), customer_name: 'Carla Dias' },
      { id: 'o9', number: 1034, status: 'cancelled', total: 33, fulfillment: 'delivery', created_at: ago(70), customer_name: 'Rafael Costa' },
    ],
    products: [{ id: 'p1', name: 'Pizza calabresa', description: 'x', price: 49.9, image_path: null, is_active: true, track_stock: false, stock_qty: 0, product_addon_groups: [] },
      { id: 'p2', name: 'Refrigerante', description: null, price: 8, image_path: 'a.jpg', is_active: true, track_stock: false, stock_qty: 0, product_addon_groups: [] }],
  },
  zero: {
    summary: { today_orders: 0, today_sales: 0, today_received: 0, pending_orders: 0, in_progress: 0, is_open: true,
      last_7_days: [-6, -5, -4, -3, -2, -1, 0].map((n) => ({ day: day(n), orders: 0, sales: 0 })) },
    open: [], recent: [], products: [{ id: 'p1', name: 'Pizza', description: 'x', price: 49.9, image_path: 'a.jpg', is_active: true, track_stock: false, stock_qty: 0, product_addon_groups: [] }],
  },
}

const browser = await chromium.launch()
const external = [], reports = []

async function open(scen, device, { platform = false } = {}) {
  const s = SCEN[scen]
  const ctx = await browser.newContext({ ...device, permissions: ['clipboard-read', 'clipboard-write'], timezoneId: 'America/Sao_Paulo' })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u) })
  await page.routeWebSocket(/supabase\.co/, () => { /* tempo real simulado: aceita e fica quieto */ })
  await page.route(`${SB}/**`, async (route) => {
    const u = new URL(route.request().url()); const p = u.pathname
    const json = (b, st = 200) => route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(b) })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: platform ? 'platform_owner' : null, memberships: [{ tenant_id: TID, slug: 'qa-pizzaria', name: 'Pizzaria Bella Massa', tenant_status: 'active', is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: 'm1' }] })
    if (p.endsWith('/rpc/get_my_entitlements')) return json(ent)
    if (p.endsWith('/rpc/get_my_permissions')) return json(PERMS)
    if (p.endsWith('/feature_catalog')) return json(catalog)
    if (p.endsWith('/permissions')) return json(permFeature)
    if (p.endsWith('/rpc/dashboard_summary')) return json(s.summary)
    if (p.endsWith('/rpc/report_sales')) {
      const a = JSON.parse(route.request().postData() || '{}'); reports.push(a)
      const by = s.summary.last_7_days.filter((d) => d.sales > 0)
      const orders = by.reduce((x, d) => x + d.orders, 0) * (a.p_from < day(-7) ? 4 : 1), sales = by.reduce((x, d) => x + d.sales, 0) * (a.p_from < day(-7) ? 4 : 1)
      return json({ orders, sales, avg_ticket: orders ? Math.round(sales / orders * 100) / 100 : 0, received: sales * 0.9, by_day: a.p_from < day(-7)
        ? Array.from({ length: 30 }, (_, i) => ({ day: day(i - 29), orders: 10 + (i % 7), sales: 600 + ((i * 137) % 900) })).filter((_, i) => i % 9 !== 4)
        : by })
    }
    if (p.endsWith('/rpc/payables_reminders')) return json(null)
    if (p.endsWith('/rpc/storefront_readiness')) return json({ published: true, missing: [], onboarding: {} })
    if (p.endsWith('/orders')) {
      const sel = u.searchParams.get('select') ?? ''
      if (sel.includes('customer_name')) return json(s.recent)
      if (sel.includes('zone_id')) return json(s.open)
      return json([])
    }
    if (p.endsWith('/tenant_settings')) return json({ estimated_minutes: 40, paused_until: null })
    if (p.endsWith('/products')) return json(s.products)
    return json([])
  })
  await page.goto(`${BASE}/app/qa-pizzaria`)
  await page.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 20000 })
  await page.waitForTimeout(900)
  return { ctx, page, errs }
}
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const android = devices['Pixel 7']
const desktop = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }

console.log('— Android, com pedidos')
{
  const { ctx, page, errs } = await open('busy', android)
  const main = page.locator('main')
  ok('topo: título Início, nome da loja e "Loja aberta"', (await main.locator('h1').textContent()) === 'Início' && (await main.innerText()).includes('Pizzaria Bella Massa') && (await page.getByTestId('status-loja').innerText()) === 'Loja aberta')
  const qa = page.getByRole('group', { name: 'Ações rápidas' })
  ok('ações rápidas: Novo pedido, Ver pedidos, Compartilhar loja', (await qa.innerText()).replace(/\s+/g, ' ').trim() === 'Novo pedido Ver pedidos Compartilhar loja' && (await qa.locator('a, button').evaluateAll((els) => els.every((e) => e.getBoundingClientRect().right <= innerWidth))), await qa.innerText())
  ok('"Novo pedido" abre o lançamento (?novo=1)', (await qa.getByRole('link', { name: 'Novo pedido' }).getAttribute('href')).endsWith('/pedidos?novo=1'))
  const hero = page.getByTestId('aguardando')
  ok('destaque "Aguardando confirmação" com 3 e o mais antigo', (await hero.innerText()).includes('3') && (await hero.innerText()).includes('há 12 min'), await hero.innerText())
  const cards = await main.locator('.grid-cols-2 > div p:first-child').allInnerTexts()
  ok('ordem dos cartões: Pedidos, Vendas, Recebido, Em preparo', JSON.stringify(cards) === JSON.stringify(['Pedidos hoje', 'Vendas hoje', 'Recebido hoje', 'Em preparo']), cards)
  ok('Em preparo = confirmados + em preparo (2)', (await main.getByText('Em preparo', { exact: true }).locator('..').locator('..').innerText()).includes('2'))
  ok('comparação com ontem (+20%)', (await main.innerText()).includes('+20% vs ontem'))
  ok('painel de atenção com pedidos a confirmar e cozinha', await page.getByTestId('atencao-pending').isVisible() && (await page.getByTestId('atencao-kitchen').innerText()).includes('2 em preparo · 1 pronto'))
  ok('Radar no Início (texto e link do Insight)', await page.getByText('ORDENA Radar').first().isVisible() && await page.getByRole('link', { name: 'Abrir o ORDENA Insight' }).isVisible())
  ok('alertas do Radar não duplicados no DOM', (await page.locator('[data-testid^="radar-alert-"]').count()) <= 3)
  ok('gráfico 7 dias com "Hoje"', (await page.getByTestId('grafico-vendas').innerText()).includes('Hoje') && (await page.locator('[data-testid="grafico-vendas"] > div').count()) === 7)
  ok('últimos pedidos (4 no celular) com primeiro nome', (await page.getByRole('list', { name: 'Últimos pedidos' }).locator('li:visible').count()) === 4 && (await main.innerText()).includes('Mariana'))
  ok('sem telefone de cliente na tela', !/\(\d\d\)\s?\d/.test(await main.innerText()))
  const bar = page.getByRole('navigation', { name: 'Atalhos' })
  ok('barra de baixo: Início, Pedidos, Cozinha, Menu', (await bar.innerText()).replace(/\s+/g, ' ').trim() === 'Início Pedidos Cozinha Menu', await bar.innerText())
  ok('sem rolagem lateral', await noHScroll(page))
  await page.screenshot({ path: `${OUT}/inicio-android.png`, fullPage: true })
  await page.screenshot({ path: `${OUT}/inicio-android-dobra.png` })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Android, dia zerado')
{
  const { ctx, page, errs } = await open('zero', android)
  const e = page.getByRole('region', { name: 'Nenhum pedido ainda hoje' })
  ok('empty state com texto e botão "Compartilhar loja pública"', await e.isVisible() && await e.getByRole('button', { name: 'Compartilhar loja pública' }).isVisible())
  ok('mostra o link da loja', (await e.innerText()).includes('/qa-pizzaria'))
  ok('sem destaque de pendentes no dia zerado', (await page.getByTestId('aguardando').count()) === 0)
  ok('gráfico zerado explica', (await page.locator('main').innerText()).includes('Ainda não há vendas nesse período'))
  ok('sem rolagem lateral', await noHScroll(page))
  await page.screenshot({ path: `${OUT}/inicio-android-zerado.png`, fullPage: true })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Computador, com pedidos (MASTER)')
{
  const { ctx, page, errs } = await open('busy', desktop, { platform: true })
  const main = page.locator('main')
  ok('sem ações rápidas do celular', !(await page.getByRole('group', { name: 'Ações rápidas' }).isVisible()))
  ok('cabeçalho: período, Resumo, Ver loja pública, Painel MASTER, Novo pedido',
    await page.getByRole('group', { name: 'Período' }).isVisible() && await main.getByRole('link', { name: 'Resumo do dia e fechamento' }).isVisible()
    && await main.getByRole('link', { name: 'Ver loja pública' }).isVisible() && await main.getByRole('link', { name: 'Painel MASTER' }).isVisible()
    && await main.getByRole('link', { name: 'Novo pedido' }).isVisible())
  const labels = (await Promise.all(['m-pedidos', 'm-vendas', 'm-ticket', 'm-recebido', 'm-aguardando'].map((id) => page.getByTestId(id).innerText()))).map((x) => x.replace(/\s+/g, ' '))
  ok('5 métricas em linha (Pedidos, Vendas, Ticket médio, Recebido, Aguardando)', labels.length === 5 && labels[2].includes('R$ 71,47') && labels[4].includes('3'), labels.join(' / '))
  const tops = await Promise.all(['m-pedidos', 'm-aguardando'].map(async (id) => Math.round((await page.getByTestId(id).boundingBox()).y)))
  ok('métricas na mesma linha', tops[0] === tops[1], tops)
  ok('Aguardando em destaque laranja', (await page.getByTestId('m-aguardando').getAttribute('class')).includes('border-brand-500'))
  ok('painel "O que precisa de atenção agora"', await page.getByRole('region', { name: 'O que precisa de atenção agora' }).isVisible())
  ok('últimos pedidos (6) com situação', (await page.getByRole('list', { name: 'Últimos pedidos' }).locator('li:visible').count()) === 6 && (await main.innerText()).includes('Aguardando confirmação'))
  ok('alertas do Radar não duplicados no DOM', (await page.locator('[data-testid^="radar-alert-"]').count()) <= 3)
  await page.screenshot({ path: `${OUT}/inicio-desktop.png`, fullPage: true })
  await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: '30 dias' }).click()
  await page.waitForTimeout(700)
  const last = reports.at(-1)
  ok('30 dias consulta report_sales com 30 dias', !!last && last.p_to === day(0) && last.p_from === day(-29), JSON.stringify(last))
  ok('gráfico com 30 barras e título de 30 dias', (await page.locator('[data-testid="grafico-vendas"] > div').count()) === 30 && await page.getByRole('heading', { name: 'Vendas · últimos 30 dias' }).isVisible())
  ok('métricas mudam para o período', (await page.getByTestId('m-pedidos').innerText()).includes('30 dias'))
  await page.screenshot({ path: `${OUT}/inicio-desktop-30d.png`, fullPage: true })
  const sidebar = page.getByRole('navigation', { name: 'Menu do estabelecimento' })
  ok('barra lateral continua com Ver loja pública e Painel MASTER', await sidebar.getByRole('link', { name: 'Ver loja pública' }).isVisible() && await sidebar.getByRole('link', { name: 'Painel MASTER' }).isVisible())
  ok('sem rolagem lateral', await noHScroll(page))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Computador, dia zerado')
{
  const { ctx, page, errs } = await open('zero', desktop)
  ok('empty state no computador', await page.getByRole('region', { name: 'Nenhum pedido ainda hoje' }).isVisible())
  ok('ticket médio sem pedidos = "—"', (await page.getByTestId('m-ticket').innerText()).includes('—'))
  await page.getByRole('button', { name: 'Compartilhar loja pública' }).click()
  await page.waitForTimeout(400)
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
  ok('compartilhar sem menu nativo copia o link e avisa', clip.endsWith('/qa-pizzaria') && (await page.getByText('Link da loja copiado').count()) > 0, clip)
  ok('sem Painel MASTER para quem não é da plataforma', (await page.locator('main').getByRole('link', { name: 'Painel MASTER' }).count()) === 0)
  await page.screenshot({ path: `${OUT}/inicio-desktop-zerado.png`, fullPage: true })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

ok('nenhuma chamada a domínio externo', external.length === 0, [...new Set(external)].join(' | '))
await browser.close()
console.log(`\n${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
