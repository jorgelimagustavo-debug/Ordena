// Uso: npm run build && npx vite preview --port 4173 &  então  node scripts/ui-mock/equipe-convite.mjs <pasta-das-capturas>
// Pente-fino S6: tela Equipe, convite por e-mail de quem ainda não tem conta, no app compilado de verdade.
// Supabase 100% simulado no navegador (page.route): nenhuma chamada ao projeto real, nenhum e-mail, nenhum dado real.
// Cenários da função staff-invite: convite enviado (200), limite da loja atingido (429 + Retry-After) e
// vínculo que falhou e foi desfeito (400). Confere a mensagem mostrada e que a tela segue utilizável.
import { createRequire } from 'node:module'
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const SB = 'https://rwxxbsijionspnocilat.supabase.co'
const BASE = process.env.BASE ?? 'http://localhost:4173'
const OUT = process.argv[2]
const TID = '22222222-2222-4222-8222-222222222222'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'dono@t.local', user_metadata: {}, app_metadata: {} } }
const PERMS = ['dashboard.view', 'employees.view', 'employees.manage', 'roles.manage', 'settings.view']
const ent = [
  ...['employee_management', 'order_management'].map((k) => ({ feature_key: k, kind: 'feature', enabled: true, limit_value: null, config: {}, source: 'plan', used: 0 })),
  { feature_key: 'max_employees', kind: 'limit', enabled: true, limit_value: 10, config: {}, source: 'plan', used: 1 },
]
const permRows = [
  { key: 'employees.view', feature_key: 'employee_management', module: 'equipe', action: 'view', label: 'Ver funcionários', sort_order: 100 },
  { key: 'employees.manage', feature_key: 'employee_management', module: 'equipe', action: 'manage', label: 'Adicionar, alterar e revogar funcionários', sort_order: 101 },
  { key: 'orders.view', feature_key: 'order_management', module: 'pedidos', action: 'view', label: 'Ver pedidos', sort_order: 10 },
]
const role = (key, name, base) => ({ id: `r-${key}`, tenant_id: TID, key, name, description: null, base_role: base, is_system: true })
const ROLES = [role('owner', 'Proprietário', 'owner'), role('attendant', 'Atendente', 'attendant'), role('kitchen', 'Cozinha', 'kitchen'),
  role('courier', 'Entregador', 'courier'), role('manager', 'Gerente', 'manager'), role('waiter', 'Garçom', 'waiter')]
const MEMBERS = [{ id: 'm1', tenant_id: TID, user_id: 'u1', role_id: 'r-owner', display_name: 'Dono', status: 'active', is_owner: true,
  created_at: '2026-12-01T12:00:00Z', revoked_at: null, created_by: null }]

// cabeçalhos que a staff-invite manda no 429 (supabase/functions/staff-invite/index.ts)
const EXPOSE = (s) => ({ 'retry-after': s, 'access-control-expose-headers': 'Retry-After' })
const browser = await chromium.launch()
const external = []
async function open(device, staffInvite) {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/Sao_Paulo' })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-rwxxbsijionspnocilat-auth-token', JSON.stringify(session)])
  const page = await ctx.newPage()
  const errs = [], calls = []
  page.on('pageerror', (e) => errs.push(e.message))
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith(SB) && !u.startsWith('data:')) external.push(u) })
  await page.routeWebSocket(/supabase\.co/, () => {})
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request(); const p = new URL(req.url()).pathname
    // só o que o Supabase/função liberam de verdade: o Retry-After só é legível se a resposta 429 o expuser
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range' }
    const json = (b, st = 200, headers = {}) => route.fulfill({ status: st, contentType: 'application/json', headers: { ...cors, ...headers }, body: JSON.stringify(b) })
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' }, body: '' })
    if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: null, memberships: [{ tenant_id: TID, slug: 'qa-equipe', name: 'Lanchonete Equipe',
      tenant_status: 'active', is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: 'm1' }] })
    if (p.endsWith('/rpc/get_my_entitlements')) return json(ent)
    if (p.endsWith('/rpc/get_my_permissions')) return json(PERMS)
    if (p.endsWith('/rpc/add_member')) { calls.push({ fn: 'add_member', body: req.postDataJSON() })
      return json({ code: 'P0002', message: 'Nenhuma conta encontrada para este e-mail. Envie um convite.', details: '{"code":"user_not_found"}', hint: null }, 404) }
    if (p.endsWith('/functions/v1/staff-invite')) { calls.push({ fn: 'staff-invite', body: req.postDataJSON() }); const [st, body, h] = staffInvite(); return json(body, st, h) }
    if (p.endsWith('/feature_catalog')) return json([])
    if (p.endsWith('/permissions')) return json(permRows)
    if (p.endsWith('/roles')) return json(ROLES)
    if (p.endsWith('/role_permissions')) return json([{ role_id: 'r-attendant', permission_key: 'orders.view' }])
    if (p.endsWith('/tenant_users')) return json(MEMBERS)
    if (p.endsWith('/profiles')) return json([{ id: 'u1', full_name: 'Dono' }])
    if (p.endsWith('/tenants')) return json({ timezone: 'America/Sao_Paulo' })
    return json([])
  })
  await page.goto(`${BASE}/app/qa-equipe/equipe`)
  await page.getByRole('heading', { name: 'Equipe', exact: true }).waitFor({ timeout: 20000 }).catch(async (e) => {
    console.log('URL', page.url(), (await page.locator('body').innerText()).slice(0, 600)); await page.screenshot({ path: `${OUT}/erro.png` }); throw e })
  return { ctx, page, errs, calls }
}
async function invite(page, email, name = 'Maria') {
  await page.getByRole('button', { name: 'Adicionar funcionário', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Adicionar funcionário' })
  await dlg.waitFor()
  await dlg.getByLabel('Nome').fill(name)
  await dlg.getByLabel('E-mail de login').fill(email)
  await dlg.getByRole('button', { name: 'Adicionar', exact: true }).click()
  return dlg
}
const desktop = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }

console.log('— Convite enviado (200)')
{
  const { ctx, page, errs, calls } = await open(desktop, () => [200, { member_id: 'm-novo' }])
  await invite(page, '  Nova.Pessoa@t.local ')
  const done = page.getByRole('dialog', { name: 'Acesso do funcionário' })
  await done.waitFor({ timeout: 8000 }).catch(() => {})
  ok('mostra "Convite enviado"', await done.getByText('Convite enviado').isVisible().catch(() => false))
  const si = calls.find((c) => c.fn === 'staff-invite')
  ok('tentou add_member primeiro e só então chamou staff-invite, com e-mail aparado', calls[0]?.fn === 'add_member' && si?.body.email === 'Nova.Pessoa@t.local' && si.body.tenant_id === TID, JSON.stringify(calls))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Limite de convites da loja atingido (429)')
{
  const { ctx, page, errs, calls } = await open(desktop, () => [429, { error: 'Limite de convites desta loja atingido (10 por hora). Tente de novo mais tarde.', retry_after: 1500 }, EXPOSE('1500')])
  const dlg = await invite(page, 'limite@t.local')
  const alert = dlg.getByRole('alert').filter({ hasText: 'Não foi possível adicionar' })
  await alert.waitFor({ timeout: 8000 }).catch(() => {})
  const txt = await alert.innerText().catch(() => '')
  ok('explica o limite (10 por hora e 30 por dia) e quando tentar (25 minutos)', /limite de convites por e-mail \(10 por hora e 30 por dia\)/.test(txt) && /Tente de novo em 25 minutos/.test(txt), txt)
  ok('oferece a alternativa (quem já tem conta entra na hora) e diz que nada mudou', /Quem já tem conta no ORDENA pode ser adicionado agora mesmo/.test(txt) && /Nada foi alterado/.test(txt), txt)
  ok('o formulário continua aberto e preenchido para tentar depois', await dlg.getByLabel('E-mail de login').inputValue() === 'limite@t.local')
  ok('uma única chamada à função (sem repetir sozinho)', calls.filter((c) => c.fn === 'staff-invite').length === 1)
  await page.screenshot({ path: `${OUT}/equipe-convite-limite-desktop.png` })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Celular: limite atingido')
{
  const { ctx, page, errs } = await open(devices['Pixel 7'], () => [429, { error: 'limite', retry_after: 7200 }, EXPOSE('7200')])
  const dlg = await invite(page, 'limite@t.local')
  const alert = dlg.getByRole('alert').filter({ hasText: 'Não foi possível adicionar' })
  await alert.waitFor({ timeout: 8000 }).catch(() => {})
  ok('mensagem visível no celular, com espera em horas', /Tente de novo em 2 horas/.test(await alert.innerText().catch(() => '')))
  ok('sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: `${OUT}/equipe-convite-limite-android.png` })
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

console.log('— Vínculo falhou e o convite foi desfeito (400)')
{
  const { ctx, page, errs } = await open(desktop, () => [400, { error: 'Papel inválido' }])
  const dlg = await invite(page, 'desfeito@t.local')
  const alert = dlg.getByRole('alert').filter({ hasText: 'Não foi possível adicionar' })
  await alert.waitFor({ timeout: 8000 }).catch(() => {})
  ok('pede para conferir e-mail e função, e diz que nada mudou', /Confira o e-mail e a função escolhida/.test(await alert.innerText().catch(() => '')) && /Nada foi alterado/.test(await alert.innerText()))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

ok('nenhuma requisição para fora do app e do Supabase simulado', external.length === 0, external.join(' '))
await browser.close()
console.log(`\n${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
