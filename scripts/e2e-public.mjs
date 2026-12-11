// E2E das telas públicas (Fase F): login/cadastro, vitrine/checkout e acompanhamento do pedido, contra o backend REAL.
// Confere: campos com 16 px em telas de toque (iPhone e iPad, sem zoom ao focar), foco visível, alvos de 44 px,
// "Mostrar senha" sem poluir o nome do campo, falhas de rede simuladas SÓ no navegador (page.route) que mostram
// a mensagem certa com "Tentar de novo" (nunca "não encontrado") e o acompanhamento que se mantém na tela sem conexão.
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://localhost:4173 node scripts/e2e-public.mjs <slug-vitrine-qa> <pasta-capturas>
// Travas: só lojas qa-* de teste da conta de QA; a morge é recusada. O único pedido criado é cancelado no fim.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^qa-/.test(SLUG)) die(`slug fora do escopo de QA: ${SLUG}`)
fs.mkdirSync(OUT, { recursive: true })

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); const anon = client()
if ((await owner.auth.signInWithPassword(qa)).error) die('login do proprietário de QA')
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const browser = await chromium.launch()
const DEVICES = [['iphone', devices['iPhone 13'], true], ['ipad', devices['iPad Mini'], true], ['desktop', { viewport: { width: 1280, height: 860 } }, false]]
// erros de console esperados: as falhas 503 que o próprio teste simula
const expected = (t) => /503|Failed to load resource/i.test(t)
async function open(opt) {
  const ctx = await browser.newContext(opt)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !expected(m.text())) errs.push(m.text()) })
  page.on('dialog', (d) => { errs.push(`diálogo nativo: ${d.message()}`); d.dismiss() })
  return { ctx, page, errs }
}
const fonts = (loc) => loc.evaluateAll((els) => els.filter((e) => e.offsetParent !== null && e.type !== 'checkbox' && e.type !== 'radio')
  .map((e) => `${e.getAttribute('aria-label') ?? e.name ?? e.type}:${parseFloat(getComputedStyle(e).fontSize)}`))
const minFont = (list) => Math.min(...list.map((x) => Number(x.split(':').pop())))
const heights = (loc) => loc.evaluateAll((els) => els.filter((e) => e.offsetParent !== null)
  .map((e) => [(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30), e.offsetHeight]))  // tamanho de layout: ignora a animação de entrada do diálogo
const small = (list, min = 44) => list.filter(([, h]) => h < min)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const outline = (page) => page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 })

// ---------------- Login, cadastro e recuperação ----------------
for (const [dev, opt, touch] of DEVICES) {
  console.log(`# Entrar / Criar conta / Recuperar senha — ${dev}`)
  const { ctx, page, errs } = await open(opt)
  for (const [path, title] of [['/entrar', 'Entrar'], ['/cadastro', 'Criar conta'], ['/recuperar-senha', 'Recuperar senha']]) {
    await page.goto(`${BASE}${path}`)
    await page.getByRole('heading', { name: title, exact: true }).waitFor({ timeout: 20000 })
    const main = page.getByRole('main')
    const f = await fonts(main.locator('input, select, textarea'))
    ok(`${title}: campos com ${touch ? '16 px (sem zoom ao focar)' : 'pelo menos 14 px'}`, f.length > 0 && minFont(f) >= (touch ? 16 : 14), f.join(' '))
    if (touch) {
      const t = small(await heights(main.locator('button, a').filter({ hasNot: page.locator('xpath=ancestor::label') })))
      ok(`${title}: botões e links com alvo de 44 px`, t.length === 0, JSON.stringify(t))
    }
    ok(`${title}: sem rolagem lateral`, await noOverflow(page))
    if (dev === 'desktop') await page.screenshot({ path: `${OUT}/${path.slice(1)}-${dev}.png` })
    else await page.screenshot({ path: `${OUT}/${path.slice(1)}-${dev}.png`, fullPage: true })
  }
  // senha: nome do campo continua "Senha" e o botão alterna a visibilidade
  await page.goto(`${BASE}/entrar`)
  await page.getByRole('heading', { name: 'Entrar', exact: true }).waitFor()
  const pw = page.getByLabel('Senha', { exact: true })
  ok('"Senha" identifica um único campo, também sem "exact" (contrato dos E2E)', await pw.count() === 1 && await page.getByLabel('Senha').count() === 1)
  await pw.fill('segredo-qa')
  await page.getByRole('button', { name: 'Mostrar o que foi digitado' }).click()
  ok('mostrar senha exibe o texto e marca o botão como pressionado', await pw.getAttribute('type') === 'text' && await page.getByRole('button', { name: 'Esconder o que foi digitado' }).getAttribute('aria-pressed') === 'true')
  await page.getByRole('button', { name: 'Esconder o que foi digitado' }).click()
  ok('esconder volta ao campo de senha', await pw.getAttribute('type') === 'password')
  if (dev === 'desktop') {
    // foco visível pelo teclado: e-mail, senha e botão Entrar
    await page.goto(`${BASE}/entrar`)
    await page.getByRole('heading', { name: 'Entrar', exact: true }).waitFor()
    await page.getByRole('link', { name: 'ORDENA, página inicial' }).focus()
    const seen = []
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); seen.push([await page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || document.activeElement.type), await outline(page)]) }
    ok('foco visível (contorno de 2 px) em cada parada do teclado', seen.every(([, v]) => v), JSON.stringify(seen))
    // credenciais erradas: mensagem anunciada como alerta (conta inexistente, só uma tentativa)
    await page.getByLabel('E-mail').fill('qa.dsf.inexistente@ordena.test')
    await page.getByLabel('Senha', { exact: true }).fill('senha-errada-qa')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    ok('login recusado mostra o erro como alerta', await page.getByRole('alert').waitFor({ timeout: 15000 }).then(() => true).catch(() => false))
    // cadastro: aceite dos termos com alvo confortável
    await page.goto(`${BASE}/cadastro`)
    const terms = await page.locator('label:has(input[type=checkbox])').evaluate((e) => Math.round(e.getBoundingClientRect().height))
    ok('cadastro: aceite dos termos com alvo de 44 px', terms >= 44, terms)
  }
  ok('sem diálogos nativos e sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

// ---------------- Vitrine e checkout ----------------
const sf = must(await anon.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
if (!sf?.products?.length) die('a vitrine de QA precisa estar preparada (produtos publicados)')
for (const [dev, opt] of DEVICES.filter(([, , t]) => t)) {
  console.log(`# Vitrine e checkout — ${dev}`)
  const { ctx, page, errs } = await open(opt)
  // 1ª abertura falha (só no navegador): mensagem própria e "Tentar de novo"
  let failOnce = true
  await page.route('**/rest/v1/rpc/get_storefront', (r) => { if (failOnce) { failOnce = false; return r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"indisponível (simulado)"}' }) } return r.continue() })
  await page.goto(`${BASE}/${SLUG}`)
  const err = page.getByRole('heading', { name: 'Não foi possível abrir o cardápio' })
  ok('falha de rede ao abrir: "Não foi possível abrir o cardápio" (não "loja não encontrada")', await err.waitFor({ timeout: 20000 }).then(() => true).catch(() => false) && !(await page.getByText('Loja não encontrada').isVisible()))
  await page.getByRole('button', { name: 'Tentar de novo' }).click()
  ok('"Tentar de novo" abre o cardápio', await page.getByRole('heading', { level: 1, name: sf.tenant.name }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false))
  await page.unroute('**/rest/v1/rpc/get_storefront')
  const share = await page.getByRole('button', { name: 'Compartilhar a loja' }).boundingBox()
  ok('compartilhar com alvo de 44 px', share.height >= 44 && share.width >= 44, JSON.stringify(share))
  const search = page.getByRole('searchbox', { name: 'Buscar no cardápio' })
  await search.focus()
  ok('busca: 16 px e foco visível', parseFloat(await search.evaluate((e) => getComputedStyle(e).fontSize)) >= 16 && await outline(page))
  await search.fill('zzz')
  const clear = await page.getByRole('button', { name: 'Limpar busca' }).boundingBox()
  ok('limpar busca com alvo de 44 px', clear.height >= 44 && clear.width >= 44, JSON.stringify(clear))
  await page.getByRole('button', { name: 'Limpar busca' }).click()
  // produto sem escolha obrigatória
  const prod = sf.products.find((p) => !p.out_of_stock && p.addon_groups.every((g) => g.min_select === 0))
  await page.getByRole('main').getByRole('button', { name: new RegExp(prod.name) }).first().click()
  const dlg = page.getByRole('dialog', { name: prod.name })
  await dlg.waitFor()
  const qb = small(await heights(dlg.getByRole('button', { name: /^(Diminuir|Aumentar)$/ })))
  ok('produto: botões de quantidade com 44 px', qb.length === 0, JSON.stringify(qb))
  const nf = await fonts(dlg.locator('input, textarea'))
  ok('produto: observação com 16 px', minFont(nf) >= 16, nf.join(' '))
  for (let i = 0; i < 3; i++) await dlg.getByRole('button', { name: 'Aumentar' }).click()
  await dlg.getByRole('button', { name: /^Adicionar/ }).click()
  await page.getByRole('button', { name: /Ver meu carrinho/ }).click()
  const cart = page.getByRole('dialog', { name: 'Seu carrinho' })
  await cart.getByRole('radio', { name: 'Entrega' }).click()
  const cf = await fonts(cart.locator('input, select, textarea'))
  ok('checkout: todos os campos com 16 px (sem zoom no iPhone/iPad)', cf.length >= 8 && minFont(cf) >= 16, cf.join(' '))
  const ct = small(await heights(cart.getByRole('button', { name: /^(Diminuir|Aumentar|Remover) / })))
  ok('carrinho: diminuir, aumentar e remover com 44 px', ct.length === 0, JSON.stringify(ct))
  if (sf.features.coupons) ok('cupom: "Aplicar" com 44 px', (await cart.getByRole('button', { name: 'Aplicar' }).boundingBox()).height >= 44)
  // regras de negócio intactas: região de entrega continua obrigatória e o total vem do servidor
  ok('frete por região continua exigido antes do total', (await cart.locator('dl').innerText()).includes('Selecione a região de entrega'))
  await cart.getByLabel('Região de entrega').selectOption({ index: 1 })
  ok('com a região escolhida, o servidor calcula o total', await cart.locator('dl').filter({ hasText: /Total/ }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false))
  ok('sem rolagem lateral', await noOverflow(page))
  await page.screenshot({ path: `${OUT}/checkout-${dev}.png` })
  await cart.getByRole('button', { name: `Remover ${prod.name}` }).click()
  ok('sem diálogos nativos e sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

// ---------------- Acompanhamento do pedido ----------------
console.log('# Acompanhamento do pedido — iPhone')
{
  const { ctx, page, errs } = await open(devices['iPhone 13'])
  await page.goto(`${BASE}/pedido/nao-existe`)
  ok('link inválido: "Pedido não encontrado"', await page.getByRole('heading', { name: 'Pedido não encontrado' }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false))
  await page.goto(`${BASE}/pedido/00000000-0000-4000-8000-000000000000`)
  ok('pedido que não existe: "Pedido não encontrado"', await page.getByRole('heading', { name: 'Pedido não encontrado' }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false))

  // pedido real de teste na loja de QA (retirada, pix), cancelado no fim
  const prod = sf.products.find((p) => !p.out_of_stock && p.addon_groups.every((g) => g.min_select === 0))
  const qty = Math.max(1, Math.ceil((Number(sf.settings.min_order_value) + 1) / Number(prod.final_price)))
  const placed = must(await anon.rpc('place_order', { p_slug: SLUG, p_customer_name: 'Cliente Acompanhamento QA', p_customer_phone: '(41) 98877-6655',
    p_fulfillment: 'pickup', p_payment_method: sf.settings.payment_methods[0], p_items: [{ product_id: prod.id, quantity: qty, addon_ids: [], notes: null }],
    p_address: null, p_zone_id: null, p_change_for: null, p_notes: null, p_coupon_code: null }), 'pedido')
  const order = must(await owner.from('orders').select('id, number').eq('tenant_id', mem.tenant_id).eq('number', placed.number).single(), 'pedido criado')

  await page.clock.install()
  let failFirst = true
  await page.route('**/rest/v1/rpc/get_order_public', (r) => { if (failFirst) { failFirst = false; return r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"indisponível (simulado)"}' }) } return r.continue() })
  await page.goto(`${BASE}/pedido/${placed.public_token}`)
  ok('falha de rede na 1ª carga: "Não foi possível abrir o pedido" (não "não encontrado")',
    await page.getByRole('heading', { name: 'Não foi possível abrir o pedido' }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false)
    && !(await page.getByText('Pedido não encontrado').isVisible()))
  await page.getByRole('button', { name: 'Tentar de novo' }).click()
  const h1 = page.getByRole('heading', { name: `Pedido #${placed.number}` })
  ok('"Tentar de novo" abre o pedido', await h1.waitFor({ timeout: 20000 }).then(() => true).catch(() => false))
  ok('etapa atual: "Aguardando confirmação"', (await page.locator('[aria-current="step"]').innerText()).includes('Aguardando confirmação'))
  await page.unroute('**/rest/v1/rpc/get_order_public')
  // sem conexão depois de carregado: o pedido continua na tela com aviso discreto
  await page.route('**/rest/v1/rpc/get_order_public', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"indisponível (simulado)"}' }))
  await page.clock.fastForward('00:21')
  const warn = page.getByText('Sem conexão no momento')
  ok('sem conexão: aviso aparece e o pedido continua na tela', await warn.waitFor({ timeout: 10000 }).then(() => true).catch(() => false) && await h1.isVisible() && !(await page.getByText('Pedido não encontrado').isVisible()))
  await page.unroute('**/rest/v1/rpc/get_order_public')
  // a loja confirma: a próxima atualização automática mostra a nova etapa e o aviso some
  must(await owner.rpc('update_order_status', { p_order: order.id, p_status: 'confirmed' }), 'confirmar')
  await page.clock.fastForward('00:21')
  const cur = page.locator('[aria-current="step"]')
  ok('atualiza sozinho: etapa "Confirmado" e aviso some', await cur.filter({ hasText: 'Confirmado' }).waitFor({ timeout: 10000 }).then(() => true).catch(() => false) && !(await warn.isVisible()))
  ok('"Voltar à loja" com 44 px', (await page.getByRole('link', { name: 'Voltar à loja' }).boundingBox()).height >= 44)
  ok('sem rolagem lateral', await noOverflow(page))
  await page.screenshot({ path: `${OUT}/acompanhamento-iphone.png`, fullPage: true })
  ok('sem diálogos nativos e sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  must(await owner.rpc('update_order_status', { p_order: order.id, p_status: 'cancelled', p_note: 'fim do E2E' }), 'cancelar')
  await ctx.close()
}

await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
