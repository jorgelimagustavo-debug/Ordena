// E2E no celular do assistente de criação de loja (etapa 5): cadastro da loja pela tela, loja em preparação,
// continuar depois, pendências, prévia da equipe, publicação e prévia do link.
// Uso: QA_OWNER_FILE=/caminho/qa-owner.json BASE_URL=http://localhost:4173 node scripts/e2e-wizard.mjs <slug-qa> <pasta-capturas> [pasta-imagens]
// qa-owner.json: {email,password} de uma conta qa.*@ordena.test SEM loja (nunca versionar).
// Travas: só e-mail qa.*@ordena.test, só slug "qa-…", recusa a morge; cria a loja com a conta de QA (RLS normal).
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { createClient } = require('@supabase/supabase-js')
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright')

const [SLUG, OUT, IMGS] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const env = Object.fromEntries(fs.readFileSync('/tmp/claude-0/s/967563058137/scratchpad/local.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!/^qa\.[a-z0-9.-]+@ordena\.test$/.test(qa.email)) die('só contas qa.*@ordena.test')
if (!/^qa-[a-z0-9-]{3,40}$/.test(SLUG ?? '') || SLUG === 'morge') die('slug precisa começar com qa-')
fs.mkdirSync(OUT, { recursive: true })

const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const anonSb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
{ const r = await sb.auth.signInWithPassword(qa); if (r.error) die('login: ' + r.error.message) }
{ const { data } = await sb.rpc('get_my_context'); if ((data?.memberships ?? []).some((m) => m.slug === SLUG)) die('a loja já existe para esta conta') }
{ const { data } = await sb.rpc('check_slug_available', { p_slug: SLUG }); if (!data) die('slug indisponível') }

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`  ${c ? '✔' : '✘'} ${n}${c ? '' : ' → ' + String(d).slice(0, 400)}`) }
const errs = []
const b = await chromium.launch()
const ctx = await b.newContext({ ...devices['iPhone 13'] })
const page = await ctx.newPage()
page.on('pageerror', (e) => errs.push(e.message))
const shot = (n, full = false) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: full })
const anonCtx = await b.newContext({ ...devices['iPhone 13'] })
const anon = await anonCtx.newPage()
anon.on('pageerror', (e) => errs.push('anon: ' + e.message))
const step = async (n) => page.getByText(`Etapa ${n} de 6`, { exact: true }).waitFor({ timeout: 20000 })

console.log('# Etapa 1: cadastro da loja')
await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: /Entrar/ }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await page.goto(`${BASE}/onboarding`)
await step(1)
ok('etapa 1 de 6 com título "Configure sua loja"', await page.getByRole('heading', { name: 'Configure sua loja' }).isVisible())
await page.getByLabel('Nome do estabelecimento').fill('QA Assistente (teste)')
await page.getByLabel('Endereço da sua loja').fill(SLUG)
await page.getByLabel(/WhatsApp que receberá/).fill('41900000000')
await page.getByRole('button', { name: 'Criar loja e continuar' }).click()
ok('sem tipo escolhido, pede o tipo', await page.getByRole('alert').filter({ hasText: 'tipo do seu estabelecimento' }).isVisible())
await page.getByRole('button', { name: /Pizzaria/ }).click()
ok('tipo marcado', (await page.getByRole('button', { name: /Pizzaria/ }).getAttribute('aria-pressed')) === 'true')
await shot('01-etapa1')
await page.getByRole('button', { name: 'Criar loja e continuar' }).click()
await page.waitForURL(`**/app/${SLUG}/configurar`, { timeout: 30000 })
await step(2)
ok('vai para a etapa 2 de 6 (identidade visual)', await page.getByRole('heading', { name: 'Identidade visual' }).isVisible())
ok('aviso de loja em preparação', await page.getByText('Sua loja está em preparação').isVisible())

const tid = (await sb.rpc('get_my_context')).data.memberships.find((m) => m.slug === SLUG)?.tenant_id
if (!tid || tid === '2ea6de69-6406-473a-b9bf-fef3956b01e7') die('loja criada não encontrada')
const settings = async () => (await sb.from('tenant_settings').select('*').eq('tenant_id', tid).single()).data
let st = await settings()
ok('servidor: em preparação, segmento pizzaria, etapa 2', !st.storefront_published && st.segment === 'pizzaria' && st.onboarding.step === 2, JSON.stringify(st.onboarding))

console.log('# Visitante enquanto está em preparação')
await anon.goto(`${BASE}/${SLUG}`)
await anon.getByText('Esta loja está em preparação').waitFor({ timeout: 20000 })
ok('visitante vê "em preparação" sem cardápio', !(await anon.locator('body').innerText()).includes('Ver meu carrinho'))
if (!BASE.includes('localhost')) {
  const html = await (await fetch(`${BASE}/${SLUG}`, { headers: { 'user-agent': 'WhatsApp/2.24' } })).text()
  ok('prévia do link: "Loja em preparação" e noindex', html.includes('QA Assistente (teste) — Loja em preparação') && html.includes('noindex'))
}

console.log('# Etapa 2: identidade visual')
if (IMGS) {
  await page.getByLabel('Enviar logo').setInputFiles(`${IMGS}/logo.jpg`)
  await page.getByAltText('Logo atual').waitFor({ timeout: 30000 })
  await page.getByLabel('Enviar capa').setInputFiles(`${IMGS}/capa.jpg`)
  await page.getByAltText('Capa atual').waitFor({ timeout: 30000 })
  ok('logo e capa enviados', true)
}
await page.getByLabel('Descrição curta').fill('Loja de teste do assistente do ORDENA.')
await shot('02-etapa2')
await page.getByRole('button', { name: 'Salvar e continuar' }).click()
await step(3)
st = await settings()
ok('etapa 2 salva com o progresso', st.description === 'Loja de teste do assistente do ORDENA.' && st.onboarding.done.includes('brand') && st.onboarding.step === 3 && (!IMGS || (st.logo_path && st.cover_path)), JSON.stringify(st.onboarding))

console.log('# Sair e continuar depois')
await page.goto(`${BASE}/app/${SLUG}`)
await page.getByText('Sua loja está em preparação').waitFor({ timeout: 20000 })
ok('início mostra "parou na etapa 3 de 6"', await page.getByText('Você parou na etapa 3 de 6').isVisible())
await shot('03-inicio-continuar')
await page.getByRole('link', { name: 'Continuar configuração' }).click()
await step(3)
ok('continua de onde parou (etapa 3)', await page.getByRole('heading', { name: 'Endereço e horários' }).isVisible())

console.log('# Etapa 3: endereço e horários')
await page.getByLabel('Endereço').fill('Rua de Teste, 50'); await page.getByLabel('Bairro').fill('Centro'); await page.getByLabel('Cidade').fill('Curitiba')
for (const d of ['Terça', 'Quarta', 'Sexta']) await page.getByLabel(`Abre ${d}`).check()
await page.getByLabel('Fechamento Sexta').fill('23:30')
await page.getByRole('button', { name: 'Salvar e continuar' }).click()
await step(4)
st = await settings()
ok('endereço e horários salvos', st.address_line === 'Rua de Teste, 50' && st.opening_hours.fri?.[0]?.[1] === '23:30' && st.opening_hours.tue?.length === 1 && !st.opening_hours.mon?.length, JSON.stringify(st.opening_hours))

console.log('# Etapa 4: entrega e pagamento')
for (const m of ['Pix', 'Dinheiro', 'Cartão de crédito', 'Cartão de débito', 'Vale-refeição']) { const c = page.getByLabel(m, { exact: true }); if (await c.count() && await c.isChecked()) await c.uncheck() }
await page.getByRole('button', { name: 'Salvar e continuar' }).click()
ok('sem forma de pagamento: bloqueia e avisa', await page.getByText('Marque ao menos uma forma de pagamento.').isVisible() && await page.getByText('Etapa 4 de 6', { exact: true }).isVisible())
await page.getByLabel('Pix', { exact: true }).check(); await page.getByLabel('Dinheiro', { exact: true }).check()
await page.getByLabel('Taxa de entrega (R$)').fill('7')
await page.getByLabel('Pedido mínimo (R$)').fill('15')
await shot('04-etapa4')
await page.getByRole('button', { name: 'Salvar e continuar' }).click()
await step(5)
st = await settings()
ok('taxa, mínimo e pagamentos salvos', Number(st.default_delivery_fee) === 7 && Number(st.min_order_value) === 15 && st.payment_methods.sort().join() === 'cash,pix', JSON.stringify(st.payment_methods))

console.log('# Etapa 5 e 6: sem cardápio não publica')
ok('etapa 5 informa que não há produtos', await page.getByText('Você ainda não tem produtos ativos.').isVisible())
await page.getByRole('button', { name: 'Continuar para a revisão' }).click()
await step(6)
await page.getByText('Cadastre pelo menos um produto ativo').waitFor({ timeout: 15000 })
ok('pendência de cardápio e botão Publicar desativado', await page.getByRole('button', { name: 'Publicar loja' }).isDisabled())
await shot('05-revisao-pendente', true)

console.log('# Cadastro de produto (login do dono, RLS) e prévia da equipe')
const prod = await sb.from('products').insert({ tenant_id: tid, name: 'Pizza do Teste', description: 'Mussarela e tomate.', price: 42 }).select('id').single()
ok('produto cadastrado pelo dono', !prod.error, prod.error?.message)
// os horários de teste podem deixar a loja fechada agora: o dono força "aberta" (mesma opção de Configurações)
await sb.from('tenant_settings').update({ is_open_override: true }).eq('tenant_id', tid)
await page.reload(); await step(6)
await page.getByText('Tudo pronto para publicar.').waitFor({ timeout: 15000 })
ok('sem pendências: Publicar habilitado', await page.getByRole('button', { name: 'Publicar loja' }).isEnabled())
const recs = await page.getByText('Recomendado (não impede publicar)').isVisible()
ok('recomendações não bloqueiam', recs || !!IMGS)
const prev = await ctx.newPage(); prev.on('pageerror', (e) => errs.push('prévia: ' + e.message))
await prev.goto(`${BASE}/${SLUG}`)
await prev.getByText('Prévia da sua loja: só a equipe vê.').waitFor({ timeout: 20000 })
ok('equipe vê a prévia com o produto', (await prev.locator('main').innerText()).includes('Pizza do Teste'))
await prev.getByRole('button', { name: /Pizza do Teste/ }).first().click()
await prev.getByRole('dialog').getByRole('button', { name: /Adicionar/ }).click()
await prev.getByRole('dialog').waitFor({ state: 'detached' })
await prev.getByRole('button', { name: /Ver meu carrinho/ }).click()
await prev.getByRole('radio', { name: 'Retirada' }).click()
await prev.getByText('Prévia: publique a loja para receber pedidos.').waitFor()
await prev.getByRole('dialog').getByText('Total', { exact: true }).waitFor({ timeout: 15000 })
await prev.getByRole('dialog').locator('dl[aria-busy="false"]').waitFor({ timeout: 15000 }) // cotação da retirada concluída
await prev.getByRole('dialog').locator('dl').filter({ hasText: /Total\s*R\$\s42,00/ }).waitFor({ timeout: 10000 }).catch(() => {}) // a troca para retirada pode chegar depois da 1ª cotação
ok('na prévia o servidor calcula o total (R$ 42,00)', /Total\s*R\$\s42,00/.test(await prev.getByRole('dialog').locator('dl').innerText()), await prev.getByRole('dialog').locator('dl').innerText())
ok('na prévia o botão de pedido fica desativado', await prev.getByRole('button', { name: 'Registrar pedido' }).isDisabled())
await prev.screenshot({ path: `${OUT}/06-previa-equipe.png` })
await prev.close()
await anon.reload(); await anon.getByText('Esta loja está em preparação').waitFor({ timeout: 20000 })
ok('visitante continua sem ver o cardápio', !(await anon.locator('body').innerText()).includes('Pizza do Teste'))
const direct = await anonSb.rpc('place_order', { p_slug: SLUG, p_customer_name: 'QA', p_customer_phone: '41900009999', p_fulfillment: 'pickup', p_payment_method: 'pix', p_items: [{ product_id: prod.data.id, quantity: 1 }] })
ok('pedido direto pela API recusado antes de publicar', !!direct.error, JSON.stringify(direct.data))

console.log('# Publicação')
await page.getByRole('button', { name: 'Publicar loja' }).click()
await page.getByText('Sua loja está no ar!').waitFor({ timeout: 20000 })
ok('mensagem "Sua loja está no ar!" com o link', (await page.locator('main').innerText()).includes(`/${SLUG}`))
await shot('07-publicada')
st = await settings()
ok('servidor: publicada com data de conclusão', st.storefront_published && !!st.onboarding.completed_at, JSON.stringify(st.onboarding))
await anon.reload(); await anon.getByRole('heading', { level: 1 }).waitFor({ timeout: 20000 })
const pub = await anon.locator('body').innerText()
ok('visitante vê a loja publicada com produto, taxa e pedido mínimo', pub.includes('Pizza do Teste') && pub.includes('Taxa de entrega R$') && pub.includes('Pedido mínimo R$'))
await anon.screenshot({ path: `${OUT}/08-loja-publicada.png` })
await page.goto(`${BASE}/app/${SLUG}`)
await page.getByRole('heading', { name: 'Início' }).waitFor({ timeout: 20000 })
ok('início sem o aviso de preparação depois de publicar', !(await page.getByText('Sua loja está em preparação').count()))

ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
await b.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
