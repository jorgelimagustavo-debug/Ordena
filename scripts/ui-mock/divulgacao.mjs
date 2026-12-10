// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/divulgacao.mjs <pasta-das-capturas>
// Supabase 100% simulado no navegador (page.route): nenhuma chamada ao projeto real, nenhum dado real.
// Verificação visual/funcional da tela "WhatsApp e divulgação" e da vitrine "em preparação"
// com o Supabase SIMULADO (nenhuma chamada sai para o projeto real).
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const OUT = process.argv[2]
const TID = '11111111-1111-4111-8111-111111111111'
let settings = {
  segment: 'pizzaria', accepts_delivery: true, accepts_pickup: true, address_line: 'Rua XV, 100', neighborhood: 'Centro', city: 'Curitiba',
  opening_hours: { tue: [['18:00', '23:00']], wed: [['18:00', '23:00']], thu: [['18:00', '23:00']], fri: [['18:00', '23:30']], sat: [['18:00', '23:30']], sun: [['18:00', '23:30']] },
  welcome_message: null, welcome_message_hash: null,
}
const updates = []
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'qa@t.local', user_metadata: {}, app_metadata: {} } }

const browser = await chromium.launch()
const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['clipboard-read', 'clipboard-write'] })
await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
const page = await ctx.newPage()
const external = []
page.on('request', (r) => { if (!r.url().startsWith('http://localhost') && !r.url().startsWith(SB)) external.push(r.url()) })
await page.route(`${SB}/**`, async (route) => {
  const u = new URL(route.request().url()); const m = route.request().method(); const p = u.pathname
  const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
  if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: null, memberships: [{ tenant_id: TID, slug: 'qa-pizzaria', name: 'QA Pizzaria', tenant_status: 'active', is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: 'm1' }] })
  if (p.endsWith('/rpc/get_my_entitlements')) return json([])
  if (p.endsWith('/rpc/get_my_permissions')) return json(['settings.view', 'settings.edit', 'dashboard.view'])
  // prévia completa só para a equipe da loja; aqui a sessão simulada não é da equipe
  if (p.endsWith('/rpc/get_storefront_preview')) return json(null)
  if (p.endsWith('/rpc/get_storefront')) return json({ preparing: true, tenant: { slug: 'qa-nova', name: 'Loja Nova QA', is_test: true } })
  if (p.endsWith('/feature_catalog') || p.endsWith('/permissions')) return json([])
  if (p.endsWith('/tenants')) return json({ name: 'Pizzaria do João' })
  if (p.endsWith('/delivery_zones')) return json([{ name: 'Centro' }, { name: 'Batel' }])
  if (p.endsWith('/tenant_settings')) {
    if (m === 'PATCH') {
      const body = JSON.parse(route.request().postData()); updates.push({ body, query: u.search }); settings = { ...settings, ...body }
      return json([settings])
    }
    return json(settings)
  }
  return json([])
})

await page.goto('http://localhost:4173/app/qa-pizzaria/divulgacao')
await page.getByText('Mensagem de boas-vindas', { exact: true }).waitFor()
const body = await page.locator('main').innerText()
ok('título da página', body.includes('WhatsApp e divulgação'))
ok('link público', body.includes('http://localhost:4173/qa-pizzaria'))
ok('selo Automática', body.includes('Automática'))
ok('prévia com nome da loja e horários', body.includes('Pizzaria do João tem o prazer') && body.includes('Terça a quinta: 18h às 23h'))
ok('dias de fechamento', body.includes('DIAS DE FECHAMENTO') && body.includes('Segunda'))
ok('regiões de entrega e retirada', body.includes('Entregamos em: Centro e Batel.') && body.includes('Retirada no local: Rua XV, 100, Centro, Curitiba.'))
ok('negrito renderizado sem asteriscos', !body.includes('*OLÁ!') && (await page.locator('strong', { hasText: 'OLÁ! SEJA MUITO BEM-VINDO(A)!' }).count()) === 1)
await page.screenshot({ path: `${OUT}/divulgacao-1-automatica.png`, fullPage: true })

await page.getByRole('button', { name: 'Copiar', exact: true }).click()
const clip = await page.evaluate(() => navigator.clipboard.readText())
ok('copiar leva o texto com marcadores do WhatsApp', clip.startsWith('🍕 *OLÁ! SEJA MUITO BEM-VINDO(A)!*') && clip.includes('🔗 http://localhost:4173/qa-pizzaria'))
await page.getByRole('button', { name: 'Copiar link' }).click()
ok('copiar link', (await page.evaluate(() => navigator.clipboard.readText())) === 'http://localhost:4173/qa-pizzaria')

// editar
await page.getByRole('button', { name: 'Editar' }).click()
const ta = page.getByLabel('Texto da mensagem')
await ta.fill('Olá! *Promoção* de terça na Pizzaria do João 🍕')
await page.getByRole('button', { name: 'Salvar mensagem' }).click()
await page.getByText('Personalizada', { exact: true }).waitFor()
ok('salvar grava mensagem e impressão dos dados', updates.at(-1)?.body.welcome_message === 'Olá! *Promoção* de terça na Pizzaria do João 🍕'
   && /^v1:[0-9a-f]{8}$/.test(updates.at(-1)?.body.welcome_message_hash) && updates.at(-1)?.query.includes(`tenant_id=eq.${TID}`), JSON.stringify(updates.at(-1)))
ok('salvar só envia os campos da mensagem', Object.keys(updates.at(-1).body).sort().join() === 'welcome_message,welcome_message_hash')
ok('sem aviso de dados alterados logo após salvar', !(await page.locator('main').innerText()).includes('mudaram depois da sua edição'))
await page.screenshot({ path: `${OUT}/divulgacao-2-personalizada.png`, fullPage: true })

// dados da loja mudam → aviso
settings = { ...settings, opening_hours: { ...settings.opening_hours, mon: [['18:00', '22:00']] } }
await page.reload(); await page.getByText('Personalizada', { exact: true }).waitFor()
ok('aviso quando horários mudam depois da edição', (await page.locator('main').innerText()).includes('mudaram depois da sua edição'))
await page.screenshot({ path: `${OUT}/divulgacao-3-aviso.png`, fullPage: true })
await page.getByRole('button', { name: 'Gerar de novo com os dados atuais' }).click()
await page.getByText('Automática', { exact: true }).waitFor()
ok('gerar de novo volta à automática', updates.at(-1)?.body.welcome_message === null && updates.at(-1)?.body.welcome_message_hash === null)
ok('nova mensagem traz segunda-feira', (await page.locator('main').innerText()).includes('Segunda: 18h às 22h'))

// mensagem vazia é recusada
await page.getByRole('button', { name: 'Editar' }).click()
await page.getByLabel('Texto da mensagem').fill('   ')
const before = updates.length
await page.getByRole('button', { name: 'Salvar mensagem' }).click()
await page.getByText('A mensagem não pode ficar vazia').waitFor()
ok('mensagem vazia não é salva', updates.length === before)
await page.getByRole('button', { name: 'Cancelar' }).click()

// restaurar padrão
settings = { ...settings, welcome_message: 'Texto meu' , welcome_message_hash: 'v1:00000000' }
await page.reload(); await page.getByText('Personalizada', { exact: true }).waitFor()
await page.getByRole('button', { name: 'Restaurar padrão' }).click()
// confirmação própria (Fase C) no lugar do window.confirm
await page.getByRole('alertdialog').getByRole('button', { name: 'Restaurar padrão' }).click()
await page.getByText('Automática', { exact: true }).waitFor()
ok('restaurar padrão', updates.at(-1)?.body.welcome_message === null)

// sem estouro horizontal no celular
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
ok('sem rolagem horizontal no celular', overflow <= 0, overflow)

// item no menu
await page.getByRole('button', { name: /menu/i }).first().click().catch(() => {})
ok('item no menu lateral', (await page.getByRole('link', { name: 'WhatsApp e divulgação' }).count()) >= 1)

// vitrine em preparação
await page.goto('http://localhost:4173/qa-nova')
await page.getByText('Loja Nova QA').waitFor()
const sf = await page.locator('body').innerText()
ok('vitrine em preparação: nome e aviso, sem cardápio', sf.includes('está em preparação') && !sf.includes('Buscar no cardápio'))
await page.screenshot({ path: `${OUT}/vitrine-em-preparacao.png` })

ok('nenhuma requisição para fora (só o Supabase simulado)', external.length === 0, external.join(', '))
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
