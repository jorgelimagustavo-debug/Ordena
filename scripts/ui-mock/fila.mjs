// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/fila.mjs <pasta-das-capturas>
// Pente-fino B2: fila de Pedidos com MAIS pedidos em andamento do que o limite (200), no app compilado de verdade.
// Supabase 100% simulado no navegador (page.route + routeWebSocket): nenhuma chamada ao projeto real, nenhum dado real.
// O simulador de /orders respeita os parâmetros do PostgREST que a tela usa (eq, in, lt, order, limit e count=exact),
// então o teste falha se a consulta voltar a buscar "do mais antigo, com limite".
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
const PERMS = ['dashboard.view', 'orders.view', 'orders.create', 'orders.confirm', 'orders.edit', 'orders.cancel', 'kitchen.view', 'kitchen.update', 'settings.view']
const ent = ['order_management', 'delivery_management', 'product_management']
  .map((k) => ({ feature_key: k, kind: 'feature', enabled: true, limit_value: null, config: {}, source: 'plan', used: 0 }))
const permFeature = PERMS.map((key) => ({ key, feature_key: 'order_management' }))

// Fixtures (só de teste): antigos = ontem à tarde; hoje = últimas horas. Números crescentes por ordem de chegada.
const now = Date.now()
const order = (n, at, status) => ({ tenant_id: TID, id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, number: n, customer_name: `Cliente ${n}`,
  customer_phone: '5541999990000', fulfillment: 'pickup', address: null, zone_id: null, subtotal: 20, discount: 0, delivery_fee: 0, total: 20,
  payment_method: 'pix', payment_status: 'pending', change_for: null, status, notes: null, created_at: new Date(at).toISOString(),
  coupon_code: null, whatsapp_opened_at: null, source: 'manual', table_session_id: null, order_items: [] })
const SCEN = {
  cheia: [
    ...Array.from({ length: 230 }, (_, i) => order(1001 + i, now - 30 * 3600_000 + i * 60_000, i % 2 ? 'confirmed' : 'ready')),
    ...Array.from({ length: 30 }, (_, i) => order(1231 + i, now - 90 * 60_000 + i * 60_000, i % 3 ? 'confirmed' : 'preparing')),
  ],
  normal: Array.from({ length: 5 }, (_, i) => order(501 + i, now - 50 * 60_000 + i * 60_000, 'confirmed')),
}

// Mini-PostgREST para /orders: aplica os filtros que a tela manda.
function query(rows, u) {
  let r = rows
  for (const [k, v] of u.searchParams) {
    if (['select', 'order', 'limit', 'offset'].includes(k)) continue
    const [op, ...rest] = v.split('.'); const val = rest.join('.')
    if (op === 'eq') r = r.filter((o) => String(o[k]) === val)
    else if (op === 'in') { const set = val.replace(/^\(|\)$/g, '').split(','); r = r.filter((o) => set.includes(String(o[k]))) }
    else if (op === 'lt') r = r.filter((o) => Date.parse(o[k]) < Date.parse(decodeURIComponent(val)))
    else throw new Error(`filtro não simulado: ${k}=${v}`)
  }
  const ord = u.searchParams.get('order')
  if (ord) {
    const [col, dir] = ord.split('.')
    r = [...r].sort((a, b) => (dir === 'desc' ? -1 : 1) * (Date.parse(a[col]) - Date.parse(b[col])))
  }
  const total = r.length
  const lim = u.searchParams.get('limit')
  if (lim) r = r.slice(0, Number(lim))
  return { rows: r, total }
}

const browser = await chromium.launch()
const external = [], seen = []
async function open(scen, device) {
  const rows = SCEN[scen]
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/Sao_Paulo' })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u) })
  await page.routeWebSocket(/supabase\.co/, () => { /* tempo real simulado: aceita e fica quieto */ })
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request(); const u = new URL(req.url()); const p = u.pathname
    const json = (b, st = 200, headers = {}) => route.fulfill({ status: st, contentType: 'application/json', headers, body: JSON.stringify(b) })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: null, memberships: [{ tenant_id: TID, slug: 'qa-fila', name: 'Lanchonete Fila',
      tenant_status: 'active', is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: 'm1' }] })
    if (p.endsWith('/rpc/get_my_entitlements')) return json(ent)
    if (p.endsWith('/rpc/get_my_permissions')) return json(PERMS)
    if (p.endsWith('/feature_catalog')) return json([])
    if (p.endsWith('/permissions')) return json(permFeature)
    if (p.endsWith('/tenants')) return json({ timezone: 'America/Sao_Paulo' })
    if (p.endsWith('/tenant_settings')) return json({ estimated_minutes: 40, paused_until: null })
    if (p.endsWith('/tenant_print_settings')) return json({ auto_print_on_confirm: false, paper: '80mm', copies: 1 })
    if (p.endsWith('/orders')) {
      const { rows: r, total } = query(rows, u)
      seen.push({ method: req.method(), q: u.search })
      // como o PostgREST do Supabase: Content-Range exposto ao navegador (CORS), senão o count chega nulo
      const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' }
      if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...cors, 'content-range': `*/${total}` }, body: '' })
      return json(r, 200, { ...cors, 'content-range': `0-${Math.max(r.length - 1, 0)}/${total}` })
    }
    return json([])
  })
  await page.goto(`${BASE}/app/qa-fila/pedidos`)
  await page.getByRole('heading', { name: 'Pedidos' }).waitFor({ timeout: 20000 }).catch(async (e) => { console.log('URL', page.url(), (await page.locator('body').innerText()).slice(0, 600)); await page.screenshot({ path: `${OUT}/erro.png` }); throw e })
  await page.waitForTimeout(1200)
  return { ctx, page, errs }
}
const numbers = async (page) => (await page.locator('main span.text-base.font-bold.tracking-tight').allInnerTexts())
  .filter((x) => /^#\d+$/.test(x)).map((x) => Number(x.slice(1)))
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const desktop = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }

console.log('— Computador, 260 em andamento (230 de ontem + 30 de hoje)')
{
  const { ctx, page, errs } = await open('cheia', desktop)
  const n = await numbers(page)
  ok('carrega 200 cartões (o limite)', n.length === 200, n.length)
  ok('o pedido MAIS NOVO (#1260) aparece na fila', n.includes(1260))
  ok('todos os 30 pedidos de hoje aparecem', Array.from({ length: 30 }, (_, i) => 1231 + i).every((x) => n.includes(x)))
  ok('os 60 mais antigos ficam de fora da janela (#1001 a #1060)', !n.includes(1001) && !n.includes(1060) && n.includes(1061))
  const old = page.getByTestId('fila-antigos')
  ok('aviso de pedidos antigos com a contagem do servidor (230)', (await old.innerText()).includes('230 pedidos continuam em andamento desde dias anteriores'), await old.innerText().catch(() => ''))
  ok('aviso de janela cheia (60 de fora)', (await page.getByTestId('fila-janela').innerText()) === 'Mostrando os 200 pedidos mais recentes. 60 pedidos mais antigos ficaram de fora desta lista.')
  const q = seen.find((s) => s.method === 'GET' && s.q.includes('order_items') && s.q.includes('limit=200'))
  ok('consulta da fila: mais recentes primeiro, limite 200', q && q.q.includes('order=created_at.desc'), q?.q)
  const pend = seen.find((s) => s.q.includes('status=eq.pending'))
  ok('consulta dos pendentes (alerta sonoro) também ordenada pelos mais recentes', pend && pend.q.includes('order=created_at.desc') && pend.q.includes('limit=200'), pend?.q)
  await page.screenshot({ path: `${OUT}/fila-cheia-desktop.png` })

  await old.getByRole('button', { name: 'Ver pedidos antigos' }).click()
  await page.waitForTimeout(900)
  const o = await numbers(page)
  ok('"Ver pedidos antigos": mostra os de ontem, começando pelo mais antigo (#1001)', o.length === 200 && o.includes(1001) && !o.includes(1231), `${o.length} ${o.slice(0, 3)}`)
  ok('na visão de antigos, avisa que há mais 30 para finalizar', (await page.getByTestId('fila-janela').innerText()).includes('Finalize estes para ver os demais (30)'))
  await page.getByRole('button', { name: 'Voltar à fila' }).click()
  await page.waitForTimeout(900)
  ok('"Voltar à fila" traz de novo os pedidos de hoje', (await numbers(page)).includes(1260))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Celular, 260 em andamento')
{
  const { ctx, page, errs } = await open('cheia', devices['Pixel 7'])
  ok('pedido mais novo visível na fila do celular', (await numbers(page)).includes(1260))
  ok('aviso de antigos visível no celular', await page.getByTestId('fila-antigos').isVisible())
  ok('sem rolagem lateral', await noHScroll(page))
  await page.screenshot({ path: `${OUT}/fila-cheia-android.png` })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Computador, fila normal (5 de hoje)')
{
  const { ctx, page, errs } = await open('normal', desktop)
  const n = await numbers(page)
  ok('mostra os 5, do mais antigo ao mais novo', JSON.stringify(n) === JSON.stringify([501, 502, 503, 504, 505]), n)
  ok('sem aviso de antigos nem de janela', (await page.getByTestId('fila-antigos').count()) === 0 && (await page.getByTestId('fila-janela').count()) === 0)
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

ok('nenhuma requisição externa', external.length === 0, external.join(' '))
await browser.close()
console.log(`\n${pass} ok, ${fail} falhas`)
process.exit(fail ? 1 : 0)
