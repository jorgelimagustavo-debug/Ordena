// Prévia do link (migrado de scripts/check-link-preview.mjs, mesmas 24 verificações). Só leitura.
// Requisições sem JS (como o WhatsApp) + navegador no iPhone 13. Depende da função api/loja.ts da Vercel:
// em http://localhost (vite preview) não existe e o teste é pulado.
import { test } from './helpers/fixtures'
import { check } from './helpers/checks'
import { BASE_URL, isLocalBase } from './helpers/env'
import { MORGE_ID } from './helpers/qa'

const UA = 'WhatsApp/2.24.1 A'
const get = async (p: string) => { const r = await fetch(BASE_URL + p, { headers: { 'user-agent': UA }, redirect: 'manual' }); return { r, t: await r.text() } }
const tag = (t: string, prop: string) => (new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(t) ?? [])[1]

test.describe('Prévia do link', () => {
  test.skip(isLocalBase, 'a prévia do link depende da função da Vercel (rode com BASE_URL de homologação/produção)')

  test('páginas sem JavaScript (robô do WhatsApp)', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'requisições HTTP: uma vez só, no projeto desktop')
    const { r, t } = await get('/morge')
    await check('/morge 200', r.status === 200, r.status)
    await check('título da loja', t.includes('<title>Morge — Cardápio e pedidos online</title>'))
    await check('og:title/description/url', tag(t, 'og:title') === 'Morge — Cardápio e pedidos online' && /Morge/.test(tag(t, 'og:description') ?? '') && !!tag(t, 'og:url')?.endsWith('/morge'))
    const img = tag(t, 'og:image')
    await check('og:image da loja', new RegExp(`tenant-public/${MORGE_ID.slice(0, 8)}`).test(img ?? ''), img)
    const ir = await fetch(img)
    await check('imagem responde 200 e é imagem', ir.ok && /^image\//.test(ir.headers.get('content-type') ?? ''), `${ir.status} ${ir.headers.get('content-type')}`)
    await check('JSON-LD presente', t.includes('application/ld+json'))
    await check('sem noindex na loja real', !t.includes('noindex'))
    await check('app (JS) continua referenciado', /\/assets\/index-[^"]+\.js/.test(t))
    await check('cabeçalho x-ordena-preview=store', r.headers.get('x-ordena-preview') === 'store', r.headers.get('x-ordena-preview'))
    await check('cabeçalhos de segurança mantidos', r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff')
    for (const p of ['/', '/para-lojistas', '/lojas', '/pedidos', '/entrar', '/cadastro', '/app', '/app/morge/pedidos', '/privacidade', '/nao-existe-xyz-123']) {
      const { r: pr, t: pt } = await get(p)
      await check(`${p} página padrão do app`, pr.status === 200 && pt.includes('<title>ORDENA</title>') && !pt.includes('og:title'), pr.status)
    }
    const fav = await fetch(BASE_URL + '/favicon.svg')
    await check('arquivos estáticos intactos', fav.ok && /svg/.test(fav.headers.get('content-type') ?? ''))
  })

  test('vitrine e login no navegador, sem escritas', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'iphone-13', 'navegador: uma vez só, no iPhone 13')
    const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message))
    const writes: string[] = []
    page.on('request', (q) => { if (!['GET', 'OPTIONS'].includes(q.method()) && !/rpc\/(get_storefront|quote_order)/.test(q.url())) writes.push(q.url()) })
    await page.goto('/morge'); await page.getByPlaceholder('O que você está procurando?').waitFor({ timeout: 20_000 })
    await check('vitrine da morge abre no navegador', async () => /Taxa de entrega (a partir de )?R\$/.test(await page.locator('header').innerText()))
    await page.goto('/entrar')
    await check('tela de login abre', page.getByLabel('E-mail').waitFor({ timeout: 20_000 }).then(() => true, () => false))
    await check('sem erros de JS e sem escritas', errs.length === 0 && writes.length === 0, errs.concat(writes).join(' | '))
  })
})
