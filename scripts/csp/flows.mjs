// Uso: node scripts/csp/serve.mjs dist &   então  node --import ./scripts/csp/preload.mjs scripts/csp/flows.mjs <pasta>
// Pente-fino S3: confere a Content-Security-Policy-Report-Only do vercel.json nos pontos que os testes de tela não
// exercitam, com o app compilado de verdade e o Supabase 100% simulado (nenhuma chamada ao projeto real):
//   0. autoteste: o detector acusa violações de propósito (imagem externa, script em linha, eval, fetch externo);
//   1. o cabeçalho chega na página;
//   2. Pedidos: Realtime (wss do Supabase) e impressão da comanda no iframe oculto (estilos em linha);
//   3. imagens do Storage do Supabase, data: e blob:, e download por blob: (CSV);
// e falha se houver qualquer violação fora do autoteste.
import { createRequire } from 'node:module'
const { chromium } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE ?? 'http://localhost:4173'
const OUT = process.argv[2]
const TID = '33333333-3333-4333-8333-333333333333'
const state = globalThis.__cspState
if (!state) { console.error('rode com --import ./scripts/csp/preload.mjs'); process.exit(2) }
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'qa@t.local', user_metadata: {}, app_metadata: {} } }
const PERMS = ['dashboard.view', 'orders.view', 'orders.create', 'orders.confirm', 'orders.edit', 'orders.cancel', 'kitchen.view', 'kitchen.update', 'settings.view']
const ent = ['order_management', 'delivery_management', 'product_management']
  .map((k) => ({ feature_key: k, kind: 'feature', enabled: true, limit_value: null, config: {}, source: 'plan', used: 0 }))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const now = Date.now()
const order = (n, status) => ({ tenant_id: TID, id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, number: n, customer_name: `Cliente ${n}`,
  customer_phone: '5541999990000', fulfillment: 'pickup', address: null, zone_id: null, subtotal: 30, discount: 0, delivery_fee: 0, total: 30,
  payment_method: 'pix', payment_status: 'pending', change_for: null, status, notes: 'sem cebola', created_at: new Date(now - (100 - n) * 60_000).toISOString(),
  coupon_code: null, whatsapp_opened_at: null, source: 'manual', table_session_id: null,
  order_items: [{ id: `i${n}`, product_id: null, name: 'X-Burguer', quantity: 2, unit_price: 15, total: 30, notes: null, addons: [] }] })
const ORDERS = [order(41, 'confirmed'), order(42, 'preparing')]

const browser = await chromium.launch()
const ws = []
async function open(path) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, timezoneId: 'America/Sao_Paulo' })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  await page.routeWebSocket(/supabase\.co/, (w) => { ws.push(w.url()) })
  await page.route(/^https:\/\/(example\.com|example\.org)\//, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request(); const u = new URL(req.url()); const p = u.pathname
    const json = (b, st = 200) => route.fulfill({ status: st, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' }, body: JSON.stringify(b) })
    if (p.startsWith('/storage/v1/object/public/')) return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: null, memberships: [{ tenant_id: TID, slug: 'qa-csp', name: 'Lanchonete CSP',
      tenant_status: 'active', is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: 'm1' }] })
    if (p.endsWith('/rpc/get_my_entitlements')) return json(ent)
    if (p.endsWith('/rpc/get_my_permissions')) return json(PERMS)
    if (p.endsWith('/permissions')) return json(PERMS.map((key) => ({ key, feature_key: 'order_management' })))
    if (p.endsWith('/tenants')) return json({ timezone: 'America/Sao_Paulo' })
    if (p.endsWith('/tenant_settings')) return json({ estimated_minutes: 40, paused_until: null })
    if (p.endsWith('/tenant_print_settings')) return json({ auto_print_on_confirm: false, paper: '80mm', copies: 1 })
    if (p.endsWith('/orders')) {
      const rows = u.searchParams.get('status') === 'eq.pending' ? [] : ORDERS
      if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range', 'content-range': `*/${rows.length}` }, body: '' })
      return json(rows)
    }
    return json([])
  })
  await page.goto(BASE + path)
  return { ctx, page, errs }
}
const mark = () => state.violations.length
const since = (i) => state.violations.slice(i)

console.log('— 0. Autoteste do detector (violações de propósito)')
{
  const { ctx, page } = await open('/')
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20000 })
  const i = mark()
  await page.evaluate(async () => {
    const img = new Image(); img.src = 'https://example.com/fora.png'; document.body.appendChild(img)
    const s = document.createElement('script'); s.textContent = 'window.__inline = 1'; document.body.appendChild(s)
    // eval disparado pela PÁGINA (o que o Playwright avalia direto é isento de CSP): atributo em linha que chama eval
    const e = document.createElement('img'); e.setAttribute('onerror', "eval('window.__eval = 1')"); e.src = 'data:,x'; document.body.appendChild(e)
    try { await fetch('https://example.org/x') } catch { /* idem */ }
  })
  await page.waitForTimeout(800)
  const dirs = new Set(since(i).filter((v) => v.via === 'event').map((v) => v.directive))
  ok('acusa imagem externa (img-src), script em linha (script-src-elem), atributo em linha (script-src-attr), eval (script-src) e fetch externo (connect-src)',
    ['img-src', 'script-src-elem', 'script-src-attr', 'script-src', 'connect-src'].every((d) => dirs.has(d)), [...dirs].join(', '))
  ok('só relata (Report-Only): nada foi bloqueado', since(i).every((v) => v.via !== 'event' || v.disposition === 'report')
    && await page.evaluate(() => window.__inline === 1 && window.__eval === 1))
  state.violations.splice(i)  // as violações de propósito não contam
  await ctx.close()
}

console.log('— 1. Cabeçalho na página')
{
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const res = await page.goto(BASE + '/qa-csp-loja')
  const h = res.headers()['content-security-policy-report-only'] ?? ''
  ok('Content-Security-Policy-Report-Only presente; nenhum cabeçalho que BLOQUEIA', h.includes("default-src 'self'") && !res.headers()['content-security-policy'])
  ok('Supabase (https e wss) e Storage liberados; nada além do necessário', h.includes(`connect-src 'self' ${SB} wss://rwxxbsijionspnocilat.supabase.co`)
    && h.includes(`img-src 'self' data: blob: ${SB}`) && h.includes("script-src 'self';") && !/unsafe-eval|\*/.test(h))
  await ctx.close()
}

console.log('— 2. Pedidos: Realtime e impressão da comanda')
{
  const { ctx, page, errs } = await open('/app/qa-csp/pedidos')
  await page.getByRole('heading', { name: 'Pedidos' }).waitFor({ timeout: 20000 })
  await page.waitForTimeout(1500)
  if (process.env.CSP_DEBUG) console.log((await page.locator('main').innerText()).slice(0, 1500))
  ok('conectou ao Realtime do Supabase (wss)', ws.some((u) => u.startsWith('wss://rwxxbsijionspnocilat.supabase.co/realtime/')), ws.join(' '))
  const printed = page.evaluate(() => new Promise((r) => { window.addEventListener('ordena:print', (e) => r(e.detail), { once: true }); setTimeout(() => r(null), 8000) }))
  await page.getByRole('button', { name: 'Imprimir comanda' }).first().click()
  const info = await printed
  ok('comanda enviada à impressão (iframe oculto com <style> e style="")', info?.kind === 'order', JSON.stringify(info))
  const html = await page.evaluate(() => document.getElementById('ordena-print-frame')?.contentDocument?.documentElement.outerHTML ?? '')
  ok('o iframe tem a comanda com estilos em linha', /<style>/.test(html) && /X-Burguer/.test(html))
  await page.waitForTimeout(500)
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await page.screenshot({ path: `${OUT}/csp-pedidos.png` })

  console.log('— 3. Imagens do Storage, data:, blob: e download por blob:')
  const r = await page.evaluate(async (sb) => {
    const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(true); i.onerror = () => res(false); i.src = src; document.body.appendChild(i) })
    const blob = URL.createObjectURL(new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], { type: 'image/png' }))
    const out = {
      storage: await load(`${sb}/storage/v1/object/public/tenant-public/loja/logo.png`),
      data: await load('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
      blob: await load(blob),
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['a;b\n1;2'], { type: 'text/csv' })); a.download = 'x.csv'; document.body.appendChild(a)
    out.csvBlob = a.href.startsWith('blob:')
    return out
  }, SB)
  ok('logo/capa/foto do Storage do Supabase carrega', r.storage)
  ok('imagem data: e prévia blob: carregam', r.data && r.blob)
  ok('download de CSV por blob: montado', r.csvBlob)
  await page.waitForTimeout(500)
  await ctx.close()
}

await browser.close()
const v = state.violations
ok(`nenhuma violação de CSP nos fluxos (${state.documents} páginas com o cabeçalho)`, v.length === 0 && state.documents >= 3, JSON.stringify(v.slice(0, 5)))
console.log(`\n${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
