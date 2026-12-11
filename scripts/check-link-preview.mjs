// Verificação da prévia do link (etapa 4), só leitura: requisições sem JS (como o WhatsApp) + navegador.
// Uso: node scripts/check-link-preview.mjs https://ordenaapp.com.br
import { createRequire } from 'node:module'
const BASE = process.argv[2]; const extra = process.argv[3] ? JSON.parse(process.argv[3]) : {}
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`  ${c ? '✔' : '✘'} ${n}${c ? '' : ' ' + String(d).slice(0, 300)}`) }
const get = async (p, ua = 'WhatsApp/2.24.1 A') => { const r = await fetch(BASE + p, { headers: { 'user-agent': ua, ...extra }, redirect: 'manual' }); return { r, t: await r.text() } }
const tag = (t, prop) => (new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(t) ?? [])[1]
{ const { r, t } = await get('/morge')
  ok('/morge 200', r.status === 200, r.status)
  ok('título da loja', t.includes('<title>Morge — Cardápio e pedidos online</title>'))
  ok('og:title/description/url', tag(t, 'og:title') === 'Morge — Cardápio e pedidos online' && /Morge/.test(tag(t, 'og:description') ?? '') && tag(t, 'og:url')?.endsWith('/morge'))
  const img = tag(t, 'og:image'); ok('og:image da loja', /tenant-public\/2ea6de69/.test(img ?? ''), img)
  const ir = await fetch(img); ok('imagem responde 200 e é imagem', ir.ok && /^image\//.test(ir.headers.get('content-type') ?? ''), ir.status + ' ' + ir.headers.get('content-type'))
  ok('JSON-LD presente', t.includes('application/ld+json'))
  ok('sem noindex na loja real', !t.includes('noindex'))
  ok('app (JS) continua referenciado', /\/assets\/index-[^"]+\.js/.test(t))
  ok('cabeçalho x-ordena-preview=store', r.headers.get('x-ordena-preview') === 'store', r.headers.get('x-ordena-preview'))
  ok('cabeçalhos de segurança mantidos', r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff')
}
for (const p of ['/', '/para-lojistas', '/lojas', '/pedidos', '/entrar', '/cadastro', '/app', '/app/morge/pedidos', '/privacidade', '/nao-existe-xyz-123']) {
  const { r, t } = await get(p)
  ok(`${p} página padrão do app`, r.status === 200 && t.includes('<title>ORDENA</title>') && !t.includes('og:title'), r.status)
}
{ const r = await fetch(BASE + '/favicon.svg'); ok('arquivos estáticos intactos', r.ok && /svg/.test(r.headers.get('content-type') ?? '')) }
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright')
const b = await chromium.launch(); const c = await b.newContext({ ...devices['iPhone 13'], extraHTTPHeaders: extra }); const p = await c.newPage()
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
const writes = []; p.on('request', (q) => { if (!['GET', 'OPTIONS'].includes(q.method()) && !/rpc\/(get_storefront|quote_order)/.test(q.url())) writes.push(q.url()) })
await p.goto(BASE + '/morge'); await p.getByPlaceholder('O que você está procurando?').waitFor({ timeout: 20000 })
ok('vitrine da morge abre no navegador', /Taxa de entrega (a partir de )?R\$/.test(await p.locator('header').innerText()))
await p.goto(BASE + '/entrar'); await p.getByLabel('E-mail').waitFor({ timeout: 20000 }); ok('tela de login abre', true)
ok('sem erros de JS e sem escritas', errs.length === 0 && writes.length === 0, errs.concat(writes).join(' | '))
await b.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`); process.exit(fail ? 1 : 0)
