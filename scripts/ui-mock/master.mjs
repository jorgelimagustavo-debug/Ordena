// Painel MASTER (Design System, Fase G) com o Supabase 100% SIMULADO no navegador (page.route).
// Nenhuma chamada sai para o projeto real, nenhum acesso de administrador é concedido a ninguém e
// os dados abaixo existem só dentro deste navegador de teste (nunca são gravados em lugar nenhum).
// Cobre, no iPhone 13, iPad Mini e desktop: carregamento, erro com "Tentar de novo", vazio e preenchido;
// áreas de toque de 44 px e campos de 16 px no toque; foco visível pelo teclado; sem rolagem lateral;
// gráfico de receita com barras proporcionais; motivo obrigatório (modal) no lugar do prompt() do navegador.
// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/master.mjs <pasta-das-capturas>
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const OUT = process.argv[2]
if (!OUT) { console.error('Informe a pasta das capturas'); process.exit(2) }
fs.mkdirSync(OUT, { recursive: true })
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'master@exemplo.local', user_metadata: {}, app_metadata: {} } }

// ---- dados simulados (somente neste navegador) ----
const T1 = 'aaaaaaaa-0000-4000-8000-000000000001', T2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const sub = (plan, status) => ({ id: 's-' + plan, status, plan, plan_code: plan.toLowerCase(), version: 1, cycle: 'monthly', price: 99.9, trial_ends_at: null,
  period_end: '2027-01-10T00:00:00Z', grace_until: null, cancel_at_period_end: false, is_valid: true })
const TENANTS = [
  { id: T1, name: 'Loja Simulada Um', slug: 'sim-um', status: 'active', is_test: false, created_at: '2026-10-01T12:00:00Z', owner_email: 'um@exemplo.local', whatsapp: null,
    subscription: sub('Pro', 'active'), usage: { max_products: 12 }, members: 3, orders_30d: 41 },
  { id: T2, name: 'Loja Simulada Teste', slug: 'sim-teste', status: 'active', is_test: true, created_at: '2026-11-01T12:00:00Z', owner_email: 'dois@exemplo.local', whatsapp: null,
    subscription: sub('Basic', 'trialing'), usage: { max_products: 2 }, members: 1, orders_30d: 0 },
]
const METRICS = { mrr: 1998, tenants_total: 20, tenants_active: 19, tenants_suspended: 1, subs_by_status: { active: 15, trialing: 4, past_due: 1 },
  subs_by_plan: [{ plan: 'Basic', count: 8, mrr: 399.2 }, { plan: 'Pro', count: 7, mrr: 1598.8 }], delinquent_count: 1, delinquent_amount: 99.9, trialing: 4,
  revenue_30d: 1898.1, revenue_by_month: [{ month: '2026-08', amount: 500 }, { month: '2026-09', amount: 1000 }, { month: '2026-10', amount: 1500 }, { month: '2026-11', amount: 2000 }],
  cancellations_30d: 0, new_tenants_30d: 3 }
const EMPTY_METRICS = { ...METRICS, mrr: 0, tenants_total: 0, tenants_active: 0, tenants_suspended: 0, subs_by_status: {}, subs_by_plan: [], delinquent_count: 0,
  delinquent_amount: 0, trialing: 0, revenue_30d: 0, revenue_by_month: [], new_tenants_30d: 0 }
const AI = { enabled: true, model: 'modelo-simulado', cap_usd: 10, warn_ratio: 0.8, spent_usd: 8.5, reserved_usd: 0, calls: 17, warned_at: null, blocked: false,
  usd_per_m_input: 3, usd_per_m_output: 15, tenant_daily_limit: 5, tenant_monthly_usd: 2, max_pages: 6, history: [], top_tenants: [{ slug: 'sim-um', spent_usd: 4.2, calls: 8 }] }
const DETAIL = {
  effective: [{ feature_key: 'max_products', kind: 'limit', enabled: true, limit_value: 100, source: 'plan', used: 12 }, { feature_key: 'coupons', kind: 'feature', enabled: false, limit_value: null, source: 'plan', used: 0 }],
  exceptions: [{ id: 'x1', feature_key: 'coupons', enabled: true, limit_value: null, unlimited: false, reason: 'Acordo simulado', starts_at: '2026-11-01T00:00:00Z', expires_at: null, revoked_at: null, created_at: '2026-11-01T00:00:00Z' }],
  events: [{ type: 'subscription.created', from_status: null, to_status: 'active', payload: { reason: 'Cadastro' }, created_at: '2026-10-01T12:00:00Z' }],
  checkouts: [{ id: 'c1', kind: 'renewal', amount: 99.9, status: 'pending', provider: 'pix', created_at: '2026-12-01T12:00:00Z', approved_at: null }] }
const LOGS = [{ id: 1, tenant_id: T1, actor_user_id: 'u1', action: 'plan.update', entity: 'plans', entity_id: 'p1', before: { is_public: false }, after: { is_public: true }, reason: 'Ajuste simulado', created_at: '2026-12-01T10:00:00Z' }]
const SETTINGS = [{ key: 'grace_days', value: 5, description: 'Dias de tolerância', updated_at: '2026-11-01T00:00:00Z' }]
const PLANS = [{ id: 'p1', code: 'basic', name: 'Basic', description: null, highlight: null, is_active: true, is_public: true, sort_order: 1, current_version_id: 'v1' }]
const VERSIONS = [{ id: 'v1', plan_id: 'p1', version: 1, status: 'published', price_monthly: 49.9, price_yearly: null, yearly_discount_pct: 0, promo_discount_pct: 0, trial_days: 3, notes: null, published_at: '2026-10-01T00:00:00Z', created_at: '2026-10-01T00:00:00Z' }]
const CATALOG = [{ key: 'max_products', kind: 'limit', name: 'Produtos', description: null, module: 'menu', sort_order: 1, is_active: true }, { key: 'coupons', kind: 'feature', name: 'Cupons', description: null, module: 'sales', sort_order: 2, is_active: true }]
const ENTS = [{ plan_version_id: 'v1', feature_key: 'max_products', enabled: true, limit_value: 100, config: {} }, { plan_version_id: 'v1', feature_key: 'coupons', enabled: true, limit_value: null, config: {} }]

function data(p, mode) {
  const empty = mode === 'empty'
  if (p.endsWith('/rpc/admin_metrics')) return empty ? EMPTY_METRICS : METRICS
  if (p.endsWith('/rpc/platform_ai_usage')) return empty ? { ...AI, spent_usd: 0, calls: 0, top_tenants: [] } : AI
  if (p.endsWith('/rpc/admin_tenants_overview')) return empty ? [] : TENANTS
  if (p.endsWith('/rpc/admin_tenant_entitlements')) return DETAIL
  if (p.endsWith('/rpc/admin_revoke_exception') || p.endsWith('/rpc/admin_approve_checkout')) return null
  if (p.includes('/rpc/')) return null
  if (p.endsWith('/audit_logs')) return empty ? [] : LOGS
  if (p.endsWith('/platform_settings')) return empty ? [] : SETTINGS
  if (p.endsWith('/plans')) return PLANS
  if (p.endsWith('/plan_versions')) return VERSIONS
  if (p.endsWith('/feature_catalog')) return CATALOG
  if (p.endsWith('/plan_entitlements')) return ENTS
  return []
}

const SIZES = [['iphone', devices['iPhone 13'], true], ['ipad', devices['iPad Mini'], true], ['desktop', { viewport: { width: 1280, height: 860 } }, false]]
const browser = await chromium.launch()
for (const [name, opt, touch] of SIZES) {
  console.log(`# MASTER simulado — ${name}`)
  const ctx = await browser.newContext({ ...opt, deviceScaleFactor: 1 })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
  const state = { mode: 'data', delay: 0 }
  const calls = [], outside = []
  await ctx.route('**/*', async (route) => {
    const u = route.request().url()
    if (u.startsWith(BASE) || u.startsWith('data:')) return route.continue()
    if (!u.startsWith(SB)) { outside.push(u); return route.abort() }
    const p = new URL(u).pathname
    calls.push({ p, body: route.request().postData() })
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: 'platform_owner', memberships: [] })
    if (state.delay) await new Promise((r) => setTimeout(r, state.delay))
    if (state.mode === 'error') return json({ message: 'falha simulada', code: 'XX000' }, 500)
    return json(data(p, state.mode))
  })
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', (e) => errs.push(e.message))
  const main = page.locator('main')
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const go = async (path, heading) => { await page.goto(BASE + path); if (heading) await main.getByRole('heading', { name: heading, level: 1 }).waitFor({ timeout: 10000 }) }
  // alvos de toque: tudo que é clicável no conteúdo principal precisa de 44 px de altura em tela de toque
  const smallTargets = () => main.locator('button:visible, a:visible, input:visible:not([type=hidden]), select:visible, label:has(input[type=checkbox]):visible')
    .evaluateAll((els) => els.filter((e) => !e.closest('p, td span, li p') || e.tagName !== 'A').map((e) => {
      const r = e.getBoundingClientRect(); return r.height < 43.5 && !(e.tagName === 'INPUT' && e.type === 'checkbox') ? `${e.tagName}:${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24)}(${Math.round(r.height)})` : null }).filter(Boolean))
  const smallFonts = () => main.locator('input:visible:not([type=checkbox]), select:visible, textarea:visible').evaluateAll((els) => els.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length)

  // 1) Carregamento: esqueleto com status acessível (resposta atrasada)
  state.delay = 1500
  await page.goto(BASE + '/master')
  ok('Indicadores: esqueleto de carregamento anunciado', await main.getByRole('status').filter({ hasText: 'Carregando indicadores' }).waitFor({ timeout: 1400 }).then(() => true, () => false))
  state.delay = 0
  await main.getByRole('heading', { name: 'Indicadores da plataforma', level: 1 }).waitFor()

  // 2) Preenchido
  ok('Indicadores: MRR simulado na tela', await main.getByText('MRR', { exact: true }).first().isVisible())
  const chart = main.getByRole('img', { name: /Receita por mês/ })
  ok('Indicadores: gráfico de receita com nome acessível', await chart.count() === 1)
  const bars = await chart.locator('[title]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  const area = await chart.evaluate((e) => e.getBoundingClientRect().height)
  ok('Indicadores: barras proporcionais (maior ≈ 4× a menor e ocupando a área)', bars.length === 4 && Math.abs(bars[3] / bars[0] - 4) < 0.3 && bars[3] > area * 0.75, `${bars.map(Math.round)} / ${Math.round(area)}`)
  ok('Indicadores: barra de uso da IA (progressbar 85%)', await main.getByRole('progressbar', { name: 'Uso do teto mensal de IA' }).getAttribute('aria-valuenow') === '85')
  ok('Indicadores: aviso de 85% do teto como status', await main.getByRole('status').filter({ hasText: '85% do teto mensal' }).count() === 1)
  ok('Indicadores: sem rolagem lateral', await noHScroll())
  await page.screenshot({ path: `${OUT}/master-indicadores-${name}.png`, fullPage: true })

  // Estabelecimentos: lista (cartões no celular, tabela no desktop), teste escondido, busca e caixa "mostrar testes"
  await go('/master/estabelecimentos', 'Estabelecimentos')
  await main.getByText('Loja Simulada Um').filter({ visible: true }).first().waitFor()
  const table = main.locator('table')
  ok(`Estabelecimentos: ${touch && name === 'iphone' ? 'cartões no celular' : 'tabela'} visível`, name === 'iphone' ? await main.getByRole('list', { name: 'Estabelecimentos' }).isVisible() && !(await table.isVisible()) : await table.isVisible())
  ok('Estabelecimentos: loja de teste escondida por padrão', await main.getByText('Loja Simulada Teste').filter({ visible: true }).count() === 0)
  await main.getByLabel('Mostrar estabelecimentos de teste').check()
  ok('Estabelecimentos: "mostrar testes" revela a loja de teste', await main.getByText('Loja Simulada Teste').filter({ visible: true }).count() >= 1)
  const search = main.getByRole('searchbox', { name: 'Buscar' })
  await search.fill('sim-um')
  await page.waitForTimeout(400)
  ok('Estabelecimentos: busca enviada ao servidor como p_search', calls.some((c) => c.p.endsWith('/rpc/admin_tenants_overview') && c.body?.includes('"p_search":"sim-um"')))
  if (touch) {
    ok('Estabelecimentos: alvos de toque ≥ 44 px', (await smallTargets()).length === 0, (await smallTargets()).join(', '))
    ok('Estabelecimentos: campos com 16 px no toque (sem zoom no iPhone)', await smallFonts() === 0)
  }
  // foco visível pelo teclado
  await search.focus(); await page.keyboard.press('Tab')
  const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 })
  ok('Estabelecimentos: foco do teclado visível (contorno de 2 px)', outline)
  ok('Estabelecimentos: sem rolagem lateral', await noHScroll())
  await page.screenshot({ path: `${OUT}/master-estabelecimentos-${name}.png`, fullPage: true })

  // Detalhe: motivo obrigatório em modal (sem prompt do navegador)
  await go(`/master/estabelecimentos/${T1}`, 'Loja Simulada Um')
  let dialogs = 0; page.on('dialog', (d) => { dialogs++; d.dismiss() })
  await main.getByRole('button', { name: 'Revogar' }).filter({ visible: true }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Revogar exceção' })
  await dlg.waitFor(); await page.waitForTimeout(400) // fim da animação de abertura
  const confirm = dlg.getByRole('button', { name: 'Revogar' })
  ok('Detalhe: confirmar fica bloqueado sem motivo', await confirm.isDisabled())
  await dlg.getByLabel('Motivo da revogação').fill('Fim do acordo simulado')
  await confirm.click({ timeout: 5000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/falha-revogar-${name}.png` }); throw e })
  await page.waitForTimeout(400)
  ok('Detalhe: revogação enviada com o motivo digitado', calls.some((c) => c.p.endsWith('/rpc/admin_revoke_exception') && c.body?.includes('Fim do acordo simulado')))
  ok('Detalhe: nenhum prompt()/alert() do navegador', dialogs === 0)
  ok('Detalhe: "Ver loja" com aparência de botão e aviso de nova aba', await main.getByRole('link', { name: /Ver loja.*nova aba/ }).count() === 1)
  if (touch) ok('Detalhe: alvos de toque ≥ 44 px', (await smallTargets()).length === 0, (await smallTargets()).join(', '))
  ok('Detalhe: sem rolagem lateral', await noHScroll())
  await page.screenshot({ path: `${OUT}/master-detalhe-${name}.png`, fullPage: true })
  await go('/master/estabelecimentos/bbbbbbbb-0000-4000-8000-000000000009')
  await main.getByText('Estabelecimento não encontrado').waitFor({ timeout: 10000 })
  ok('Detalhe: endereço inexistente mostra "não encontrado" (sem carregar para sempre)', await main.getByRole('link', { name: 'Voltar aos estabelecimentos' }).isVisible())

  // Auditoria, Planos, Simulador e Parâmetros preenchidos
  await go('/master/auditoria', 'Auditoria')
  await main.getByRole('button', { name: 'Detalhes' }).filter({ visible: true }).first().click()
  const ad = page.getByRole('dialog')
  ok('Auditoria: detalhes com "Antes" e "Depois"', await ad.getByRole('heading', { name: 'Antes' }).isVisible() && await ad.getByRole('heading', { name: 'Depois' }).isVisible())
  await page.keyboard.press('Escape')
  ok('Auditoria: filtro com nome acessível', await main.getByRole('searchbox', { name: 'Filtrar por ação ou entidade' }).count() === 1)
  if (touch) ok('Auditoria: alvos de toque ≥ 44 px', (await smallTargets()).length === 0, (await smallTargets()).join(', '))
  await page.screenshot({ path: `${OUT}/master-auditoria-${name}.png`, fullPage: true })
  await go('/master/planos', 'Planos e recursos')
  ok('Planos: comparativo rolável com nome acessível', await main.getByRole('region', { name: 'Comparativo das versões à venda' }).count() === 1)
  ok('Planos: sem rolagem lateral', await noHScroll())
  await go('/master/simulador', 'Simulador de planos')
  ok('Simulador: orienta quando não há loja de teste', await main.getByText('Nenhum estabelecimento de teste ainda').count() === 0) // há uma loja de teste simulada
  ok('Simulador: sem rolagem lateral', await noHScroll())
  await go('/master/configuracoes', 'Configurações da plataforma')
  ok('Parâmetros: campo do parâmetro rotulado', await main.getByLabel('grace_days').count() === 1)
  if (touch) ok('Parâmetros: campos com 16 px no toque', await smallFonts() === 0)

  // 3) Vazio
  state.mode = 'empty'
  await go('/master', 'Indicadores da plataforma')
  ok('Vazio: gráfico mostra "Sem receita registrada"', await main.getByText('Sem receita registrada').isVisible())
  await go('/master/estabelecimentos', 'Estabelecimentos')
  ok('Vazio: estabelecimentos com orientação', await main.getByText('Nenhum estabelecimento ainda').isVisible())
  await go('/master/auditoria', 'Auditoria')
  ok('Vazio: auditoria com orientação', await main.getByText('Nenhum registro ainda').isVisible())
  await go('/master/configuracoes', 'Configurações da plataforma')
  ok('Vazio: parâmetros com orientação', await main.getByText('Nenhum parâmetro cadastrado').isVisible())

  // 4) Erro + "Tentar de novo"
  state.mode = 'error'
  for (const [path, title, h1] of [['/master', 'Não foi possível carregar os indicadores', 'Indicadores da plataforma'], ['/master/estabelecimentos', 'Não foi possível carregar os estabelecimentos', 'Estabelecimentos'],
    ['/master/auditoria', 'Não foi possível carregar a auditoria', 'Auditoria'], ['/master/configuracoes', 'Não foi possível carregar os parâmetros', 'Configurações da plataforma'],
    ['/master/planos', 'Não foi possível carregar os planos'], [`/master/estabelecimentos/${T1}`, 'Não foi possível carregar o estabelecimento']]) {
    state.mode = 'error'
    await go(path, h1)
    await main.getByText(title).waitFor({ timeout: 10000 }).catch(() => {})
    const shown = await main.getByText(title).isVisible()
    state.mode = 'data'
    await main.getByRole('button', { name: 'Tentar de novo' }).first().click().catch(() => {})
    await page.waitForTimeout(500)
    ok(`Erro em ${path}: explica e recupera com "Tentar de novo"`, shown && !(await main.getByText(title).isVisible()))
  }
  if (name === 'iphone') await page.screenshot({ path: `${OUT}/master-erro-${name}.png` })

  ok('Nenhuma chamada fora do Supabase simulado e do app local', outside.length === 0, outside.slice(0, 3).join(' '))
  ok('Sem erros de JavaScript nas páginas', errs.length === 0, errs.join(' | ').slice(0, 300))
  await ctx.close()
}
await browser.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
