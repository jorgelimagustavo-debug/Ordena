// E2E do CONNECT CRM contra um Supabase LOCAL (o teste muda datas de pedidos de QA para simular clientes
// antigos, por isso recusa qualquer banco que não seja 127.0.0.1/localhost).
// Uso:
//   ENV_FILE=local.env LOCAL_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres BASE_URL=http://127.0.0.1:3000 \
//   QA_OWNER_FILE=dono.json QA_OTHER_FILE=outra.json QA_OTHER_SLUG=<slug> QA_BASIC_FILE=basic.json QA_BASIC_SLUG=<slug> \
//   QA_ATTENDANT_FILE=atendente.json QA_LIMITED_FILE=limitado.json node scripts/e2e-crm.mjs <slug-qa-pro> <pasta-capturas>
//   dono      → proprietário da loja PRO <slug-qa-pro> (loja nova, sem clientes)
//   outra     → proprietário de outra loja PRO de QA (isolamento)
//   basic     → proprietário de uma loja BASIC de QA (o módulo não existe no plano)
//   atendente → membro da loja PRO com o papel Atendente (sem crm.view)
//   limitado  → papel personalizado: crm.view + customers.view + crm.edit + coupons.view
//               (sem histórico, campanhas, exportação, critérios e cadastro de clientes)
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const DB = process.env.LOCAL_DB_URL ?? ''
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? die('defina ENV_FILE (Supabase local)'), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const isLocal = (u) => /^(postgresql|http):\/\/[^@]*@?(127\.0\.0\.1|localhost)[:/]/.test(u)
if (!isLocal(env.VITE_SUPABASE_URL ?? '') || !isLocal(DB)) die('só roda contra o Supabase local')
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const OTHER_SLUG = process.env.QA_OTHER_SLUG, BASIC_SLUG = process.env.QA_BASIC_SLUG
for (const s of [SLUG, OTHER_SLUG, BASIC_SLUG]) if (!s || !/^qa-/.test(s)) die(`slug fora do escopo de QA: ${s}`)
const read = (k) => (process.env[k] ? JSON.parse(fs.readFileSync(process.env[k], 'utf8')) : die(`defina ${k}`))
const qa = read('QA_OWNER_FILE'), other = read('QA_OTHER_FILE'), basic = read('QA_BASIC_FILE'), attendant = read('QA_ATTENDANT_FILE'), limited = read('QA_LIMITED_FILE')
fs.mkdirSync(OUT, { recursive: true })
const sql = (q) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-Atqc', q], { encoding: 'utf8' }).trim()

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (cred, what) => { const c = client(); if ((await c.auth.signInWithPassword(cred)).error) die(`login ${what}`); return c }
const ctx = async (c, slug) => (await c.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === slug)
const owner = await signed(qa, 'dono'), otherOwner = await signed(other, 'outra loja'), basicOwner = await signed(basic, 'loja basic')
const attendantC = await signed(attendant, 'atendente'), limitedC = await signed(limited, 'limitado'), anon = client()
const mem = await ctx(owner, SLUG), mem2 = await ctx(otherOwner, OTHER_SLUG), memB = await ctx(basicOwner, BASIC_SLUG)
for (const [m, w] of [[mem, 'PRO'], [mem2, 'outra'], [memB, 'BASIC']]) if (!m || !m.is_test || m.tenant_id === MORGE) die(`loja ${w} precisa ser de teste`)
const TID = mem.tenant_id, TID2 = mem2.tenant_id, TIDB = memB.tenant_id
if (new Set([TID, TID2, TIDB]).size !== 3) die('as três lojas precisam ser diferentes')
for (const [c, w] of [[attendantC, 'atendente'], [limitedC, 'limitado']]) if (!(await ctx(c, SLUG))) die(`${w} precisa ser membro da loja PRO`)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x === undefined ? '' : typeof x === 'string' ? x : JSON.stringify(x)) } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const denied = (r) => !!r.error
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/[\u00a0\u202f]/g, ' ')
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim()
const RUN = String(Date.now() % 100000).padStart(5, '0')
const phone = (i) => `(41) 9${String(i).padStart(2, '0')}${RUN.slice(0, 2)}-${RUN.slice(1, 5)}`

console.log('# Preparação: loja PRO com pedidos reais (place_order) e clientes antigos')
must(await owner.from('tenant_settings').update({ is_open_override: true, accepts_pickup: true, min_order_value: 0, payment_methods: ['pix'], estimated_minutes: 30 })
  .eq('tenant_id', TID).select(), 'configurações')
const cat = must(await owner.from('categories').insert({ tenant_id: TID, name: 'CRM QA' }).select().single(), 'categoria')
const [P1, P2] = must(await owner.from('products').insert([
  { tenant_id: TID, category_id: cat.id, name: `Pizza CRM ${RUN}`, price: 30, is_active: true },
  { tenant_id: TID, category_id: cat.id, name: `Suco CRM ${RUN}`, price: 20, is_active: true },
]).select('id, name, price').order('price', { ascending: false }), 'produtos')
must(await otherOwner.from('tenant_settings').update({ is_open_override: true, accepts_pickup: true, min_order_value: 0, payment_methods: ['pix'] }).eq('tenant_id', TID2).select(), 'outra')
const cat2 = must(await otherOwner.from('categories').insert({ tenant_id: TID2, name: 'Outra CRM' }).select().single(), 'categoria outra')
const PX = must(await otherOwner.from('products').insert({ tenant_id: TID2, category_id: cat2.id, name: `Outra CRM ${RUN}`, price: 15, is_active: true }).select().single(), 'produto outra')

const place = async (slug, product, qty, name, ph, coupon = null) => must(await anon.rpc('place_order', { p_slug: slug,
  p_items: [{ product_id: product, quantity: qty, addon_ids: [], notes: null }], p_zone_id: null, p_coupon_code: coupon,
  p_customer_name: name, p_customer_phone: ph, p_fulfillment: 'pickup', p_payment_method: 'pix', p_change_for: null, p_notes: null, p_address: null }), `pedido ${name}`)
const ANA = `Ana CRM ${RUN}`, BRUNO = `Bruno CRM ${RUN}`, CARLA = `Carla CRM ${RUN}`, DIEGO = `Diego CRM ${RUN}`, EVA = `Eva CRM ${RUN}`
const a1 = await place(SLUG, P1.id, 2, ANA, phone(1)); await place(SLUG, P1.id, 2, ANA, phone(1)); await place(SLUG, P1.id, 2, ANA, phone(1)) // 3 × 60
await place(SLUG, P2.id, 1, BRUNO, phone(2))                                                         // 20
const c1 = await place(SLUG, P1.id, 2, CARLA, phone(3))                                                // 60, vira 100 dias atrás
const d1 = await place(SLUG, P1.id, 1, DIEGO, phone(4))                                                // 30, vira 80 dias atrás
await place(OTHER_SLUG, PX.id, 1, `Zeca Outra ${RUN}`, phone(9))
for (const s of ['confirmed', 'ready', 'delivered']) must(await owner.rpc('update_order_status', { p_order: a1.order_id, p_status: s, p_note: null }), s)
const back = (orderId, days) => sql(`begin; set local ordena.bypass_guard = 'on';
  update public.orders set created_at = now() - interval '${days} days' where id = '${orderId}' and tenant_id = '${TID}';
  select private.refresh_customer_stats('${TID}', customer_id) from public.orders where id = '${orderId}'; commit;`)
back(c1.order_id, 100); back(d1.order_id, 80)
await place(SLUG, P1.id, 2, CARLA, phone(3))                                                           // Carla volta hoje: recuperada
const ds0 = must(await owner.rpc('crm_dataset', { p_tenant: TID }), 'crm_dataset')
const byName = (n) => ds0.customers.find((c) => c.name === n)
const [ana, bruno, carla, diego] = [ANA, BRUNO, CARLA, DIEGO].map(byName)
ok('place_order criou 4 clientes com telefone normalizado (55 + DDD)', [ana, bruno, carla, diego].every((c) => c && /^5541\d{9}$/.test(c.phone)), ds0.customers.map((c) => c.phone))
ok('estatísticas: Ana 3 pedidos / R$ 180, Carla 2, Diego 1 há 80 dias', ana.orders_count === 3 && Number(ana.total_spent) === 180 && carla.orders_count === 2
  && diego.orders_count === 1 && Math.round((Date.now() - Date.parse(diego.last_order_at)) / 864e5) === 80)
// Ana: aniversário hoje (fuso da loja) e autorização de contato; Diego: autoriza contato (cadastro pela equipe)
const todaySP = new Intl.DateTimeFormat('en-CA', { timeZone: ds0.timezone || 'America/Sao_Paulo' }).format(new Date())
const birth = `${Number(todaySP.slice(0, 4)) - 30}${todaySP.slice(4)}`
const save = (c, x = {}) => owner.rpc('crm_save_customer', { p_tenant: TID, p_customer: c.id, p_name: c.name, p_phone: c.phone, p_email: null,
  p_birth_date: x.birth ?? null, p_notes: x.notes ?? null, p_tags: [], p_consent: x.consent ?? false, p_allow_similar: false })
ok('editar cliente pelo CRM (nascimento + autorização)', must(await save(ana, { birth, consent: true, notes: 'Prefere borda recheada' }), 'ana').status === 'updated')
must(await save(diego, { consent: true }), 'diego')

console.log('# Duplicados (telefone normalizado com DDI/DDD)')
const dup = await owner.rpc('crm_save_customer', { p_tenant: TID, p_customer: null, p_name: 'Duplicado Exato', p_phone: `+55 ${phone(1)}`, p_email: null,
  p_birth_date: null, p_notes: null, p_tags: [], p_consent: false, p_allow_similar: false })
ok('mesmo telefone com +55 é recusado (23505) e cita o cliente', dup.error?.code === '23505' && dup.error.message.includes(ANA), dup.error)
const noNine = phone(1).replace('(41) 9', '(41) ')
const sim = must(await owner.rpc('crm_save_customer', { p_tenant: TID, p_customer: null, p_name: 'Talvez Ana', p_phone: noNine, p_email: null,
  p_birth_date: null, p_notes: null, p_tags: [], p_consent: false, p_allow_similar: false }), 'parecido')
ok('telefone sem o 9 (mesmo DDD e final) volta como "parecido", sem gravar', sim.status === 'similar' && sim.match?.id === ana.id, sim)
ok('nada foi gravado pelo parecido', must(await owner.from('customers').select('id', { count: 'exact', head: true }).eq('tenant_id', TID).eq('name', 'Talvez Ana'), 'c') === null)

const browser = await chromium.launch()
const errors = []
async function session(cred, viewport = { width: 1280, height: 900 }) {
  const c = await browser.newContext({ viewport, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', acceptDownloads: true })
  await c.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\//, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>whatsapp</p>' }))
  const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(cred.email); await p.getByLabel('Senha').fill(cred.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  return p
}
const tid = (p, id) => p.getByTestId(id)
const text = async (p, id) => flat(await tid(p, id).first().innerText({ timeout: 15000 }).catch(() => ''))
const has = async (p, id) => (await tid(p, id).count()) > 0
const CRM = `${BASE}/app/${SLUG}/crm`
const go = async (p, path, waitId) => { await p.goto(`${CRM}${path}`); await p.getByRole('heading', { name: 'CONNECT CRM' }).waitFor({ timeout: 20000 }); if (waitId) await tid(p, waitId).first().waitFor({ timeout: 20000 }).catch(() => {}) }
const interactions = async (type, extra = {}) => { let q = owner.from('customer_interactions').select('id, customer_id, campaign_id, coupon_id').eq('tenant_id', TID).eq('type', type)
  for (const [k, v] of Object.entries(extra)) q = q.eq(k, v); return must(await q, 'interações') }
const clickContact = async (p, row) => { const pop = p.waitForEvent('popup', { timeout: 10000 }).catch(() => null); await row.getByTestId('crm-contact').click(); const w = await pop
  const url = w?.url() ?? ''; await w?.close().catch(() => {}); await p.waitForTimeout(1200); return url }

console.log('# Proprietário: visão geral')
const page = await session(qa)
await page.goto(`${BASE}/app/${SLUG}`)
ok('menu tem "CONNECT CRM"', await page.getByRole('link', { name: 'CONNECT CRM' }).first().waitFor({ timeout: 20000 }).then(() => true, () => false))
await go(page, '', 'crm-kpi-total')
ok('10 seções na navegação do módulo (com Pontos)', (await page.locator('[data-testid^="crm-nav-"]').count()) === 10)
ok('clientes = 4', (await text(page, 'crm-kpi-total')) === '4', await text(page, 'crm-kpi-total'))
ok('ativos = 3 (Ana, Bruno, Carla)', (await text(page, 'crm-kpi-active')) === '3', await text(page, 'crm-kpi-active'))
ok('inativos = 1 (Diego, 80 dias)', (await text(page, 'crm-kpi-inactive')) === '1')
ok('VIP = 1 (Ana: Bronze, 3 pedidos e R$ 180)', (await text(page, 'crm-kpi-vip')) === '1')
ok('aniversariantes hoje = 1', (await text(page, 'crm-kpi-birthdays')) === '1')
ok('taxa de recompra = 50% (2 de 4)', (await text(page, 'crm-kpi-repurchase')) === '50%', await text(page, 'crm-kpi-repurchase'))
const value = ds0.customers.reduce((s, c) => s + Number(c.total_spent), 0)
ok(`valor total = soma real dos pedidos (${brl(value)})`, (await text(page, 'crm-kpi-value')) === brl(value), await text(page, 'crm-kpi-value'))
await tid(page, 'crm-kpi-new').waitFor({ timeout: 15000 }).catch(() => {})
ok('período 30 dias: novos = 2 (Ana, Bruno)', (await text(page, 'crm-kpi-new')) === '2', await text(page, 'crm-kpi-new'))
ok('período 30 dias: recuperados = 1 (Carla, 100 dias sem comprar)', (await text(page, 'crm-kpi-recovered')) === '1', await text(page, 'crm-kpi-recovered'))
await page.screenshot({ path: `${OUT}/01-visao-geral.png`, fullPage: true })

console.log('# Clientes: cadastro, parecido, busca')
await go(page, '/clientes', 'crm-customers-count')
await page.getByRole('button', { name: 'Novo cliente' }).click()
let dlg = page.getByRole('dialog')
await dlg.getByLabel('Nome completo').fill(EVA); await dlg.getByLabel('Telefone / WhatsApp').fill(`41 98877${RUN.slice(0, 4)}`)
await dlg.getByText('O cliente autorizou receber mensagens de marketing (LGPD)').click()
await dlg.getByRole('button', { name: 'Salvar' }).click()
await page.getByTestId('crm-profile-name').waitFor({ timeout: 15000 }).catch(() => {})
ok('cadastro pela tela abre o perfil do novo cliente', (await text(page, 'crm-profile-name')) === EVA, await text(page, 'crm-profile-name'))
const eva = must(await owner.from('customers').select('id, phone, marketing_consent').eq('tenant_id', TID).eq('name', EVA).single(), 'eva')
ok('telefone salvo normalizado e consentimento gravado', eva.phone === `554198877${RUN.slice(0, 4)}` && eva.marketing_consent === true, eva)
ok('linha do tempo registra o cadastro', flat(await tid(page, 'crm-timeline').innerText().catch(() => '')).length > 0 && (await interactions('profile', { customer_id: eva.id })).length >= 1)
await go(page, '/clientes', 'crm-customers-count')
await page.getByRole('button', { name: 'Novo cliente' }).click()
dlg = page.getByRole('dialog')
await dlg.getByLabel('Nome completo').fill('Talvez Ana'); await dlg.getByLabel('Telefone / WhatsApp').fill(noNine)
await dlg.getByRole('button', { name: 'Salvar' }).click()
const warn = page.getByText('Telefone parecido com outro cadastro')
ok('telefone parecido pede confirmação na tela', await warn.waitFor({ timeout: 10000 }).then(() => true, () => false))
await page.screenshot({ path: `${OUT}/02-parecido.png` })
await page.getByRole('button', { name: 'Cancelar' }).last().click()
await page.keyboard.press('Escape')
await page.getByLabel('Buscar cliente').fill(phone(1).replace(/\D/g, '').slice(2))
await page.waitForTimeout(400)
ok('busca pelo telefone (sem DDD e sem máscara) acha só a Ana', (await page.getByTestId('crm-customer-row').count()) === 1 && (await text(page, 'crm-customer-row')).includes(ANA), await text(page, 'crm-customers-count'))
await page.getByLabel('Buscar cliente').fill(`carla crm ${RUN}`)
await page.waitForTimeout(400)
ok('busca por nome (sem diferenciar maiúsculas) acha a Carla', (await page.getByTestId('crm-customer-row').count()) === 1 && (await text(page, 'crm-customer-row')).includes(CARLA))
await page.getByLabel('Buscar cliente').fill('')
const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null)
await page.getByRole('button', { name: 'Exportar CSV' }).first().click()
const file = await (await dl)?.path().catch(() => null)
const csv = file ? fs.readFileSync(file, 'utf8') : ''
ok('exportação CSV baixa os clientes reais', csv.includes(ANA) && csv.includes(EVA) && csv.split('\n')[0].includes('Telefone'))
await page.waitForTimeout(500)
const audit = must(await owner.from('audit_logs').select('action, entity, entity_id, after').eq('tenant_id', TID).eq('action', 'export'), 'auditoria')
ok('exportação fica no log de auditoria (sem dados pessoais)', audit.some((a) => a.entity === 'crm' && a.entity_id === 'customers' && Number(a.after?.rows) >= 5)
  && !JSON.stringify(audit).includes(ANA), audit)

console.log('# Perfil: histórico, produtos, cupom')
await go(page, `/clientes/${ana.id}`, 'crm-profile-name')
ok('perfil mostra os 3 pedidos', (await tid(page, 'crm-profile-orders').locator('li').count()) === 3)
ok('produtos mais comprados: Pizza (6 un.)', flat(await tid(page, 'crm-profile-products').innerText().catch(() => '')).includes(`Pizza CRM ${RUN}`))
ok('linha do tempo com pedido entregue', /Compra concluída/i.test(flat(await tid(page, 'crm-timeline').innerText().catch(() => ''))))
await page.getByRole('button', { name: 'Atribuir cupom' }).click()
dlg = page.getByRole('dialog')
await dlg.getByRole('button', { name: 'Criar novo' }).click()
await dlg.getByRole('button', { name: 'Criar cupom' }).click()
await page.waitForTimeout(1500)
const granted = await interactions('coupon', { customer_id: ana.id })
const coupon = granted[0] && must(await owner.from('coupons').select('id, code, max_uses, discount_type, discount_value').eq('id', granted[0].coupon_id).single(), 'cupom')
ok('cupom criado nas regras da loja (código, 10%, 1 uso) e atribuído à Ana', !!coupon && /^CRM[A-Z0-9]{3}$/.test(coupon.code) && coupon.max_uses === 1 && coupon.discount_type === 'percent', coupon)
const withCoupon = await place(SLUG, P1.id, 2, ANA, phone(1), coupon.code)
const o = must(await owner.from('orders').select('discount, coupon_id').eq('id', withCoupon.order_id).single(), 'pedido com cupom')
ok('cupom vale no checkout pela validação existente (10% de R$ 60)', Number(o.discount) === 6 && o.coupon_id === coupon.id, o)
const reuse = await anon.rpc('place_order', { p_slug: SLUG, p_items: [{ product_id: P1.id, quantity: 1, addon_ids: [], notes: null }], p_zone_id: null, p_coupon_code: coupon.code,
  p_customer_name: BRUNO, p_customer_phone: phone(2), p_fulfillment: 'pickup', p_payment_method: 'pix', p_change_for: null, p_notes: null, p_address: null })
ok('limite de 1 uso bloqueia o segundo uso', denied(reuse), reuse.data)
await page.reload(); await tid(page, 'crm-profile-coupons').waitFor({ timeout: 15000 }).catch(() => {})
ok('perfil mostra o cupom como usado', /usado/.test(flat(await tid(page, 'crm-profile-coupons').innerText().catch(() => ''))))
ok('linha do tempo mostra o uso do cupom', /Cupom usado/.test(flat(await tid(page, 'crm-timeline').innerText().catch(() => ''))))
await page.screenshot({ path: `${OUT}/03-perfil.png`, fullPage: true })
await go(page, `/clientes/${bruno.id}`, 'crm-profile-name')
ok('cliente com 1 pedido: sem "preferências" inferidas', !(await has(page, 'crm-profile-products')))

console.log('# Segmentos, VIP, aniversariantes')
await go(page, '/segmentos', 'crm-seg-recurrent')
const segCount = async (s) => flat(await tid(page, `crm-seg-${s}`).locator('p').nth(1).innerText().catch(() => ''))
ok('recorrentes = 2, novos = 1 (Bruno), inativos = 1', (await segCount('recurrent')) === '2' && (await segCount('new')) === '1' && (await segCount('inactive')) === '1',
  [await segCount('recurrent'), await segCount('new'), await segCount('inactive')])
await tid(page, 'crm-seg-high_ticket').click()
ok('alto ticket sem base suficiente avisa e não classifica', (await has(page, 'crm-insufficient')) && (await segCount('high_ticket')) === '0')
await go(page, '/vip', 'crm-tier-0')
ok('VIP Bronze = 1', /^Bronze 1\b/.test(await text(page, 'crm-tier-0')), await text(page, 'crm-tier-0'))
await go(page, '/aniversariantes', 'crm-birthday-row')
const bRow = tid(page, 'crm-birthday-row').filter({ hasText: ANA })
ok('aniversariante de hoje na lista', (await bRow.count()) === 1)
await bRow.getByRole('button', { name: 'Registrar contato' }).click()
await page.waitForTimeout(1000)
ok('contato de aniversário registrado', (await interactions('birthday', { customer_id: ana.id })).length === 1)
const wa = await clickContact(page, bRow)
ok('mensagem de aniversário abre o WhatsApp com o texto', wa.includes('5541') && decodeURIComponent(wa).includes('Feliz aniversário, Ana'), wa)

console.log('# Recuperação e campanha')
await go(page, '/recuperacao', 'crm-recovery-row')
ok('15+ dias sem comprar: só Diego', (await tid(page, 'crm-recovery-row').count()) === 1 && flat(await tid(page, 'crm-recovery-row').innerText()).includes(DIEGO))
await page.getByRole('button', { name: /Preparar campanha/ }).click()
await page.waitForURL((u) => u.pathname.endsWith('/campanhas/nova'), { timeout: 15000 })
await tid(page, 'crm-campaign-message').waitFor({ timeout: 15000 })
ok('público vem da recuperação (1 cliente)', (await text(page, 'crm-campaign-audience-count')) === '1')
await tid(page, 'crm-campaign-message').fill('Oi {{nome}}')
ok('variável desconhecida bloqueia o salvamento', (await page.getByText('Variável desconhecida').count()) > 0 && await tid(page, 'crm-campaign-save').isDisabled())
await tid(page, 'crm-campaign-message').fill('Oi, {{nome_cliente}}! Volte à {{nome_loja}}, último pedido {{ultimo_pedido}}: {{link_loja}}')
const prev = await text(page, 'crm-campaign-preview')
ok('pré-visualização com dados reais do cliente', prev.startsWith('Oi, Diego!') && prev.includes(`/${SLUG}`) && !prev.includes('{{'), prev)
await tid(page, 'crm-campaign-name').fill(`Volta CRM ${RUN}`)
await tid(page, 'crm-campaign-save').click()
await page.waitForURL((u) => /\/campanhas\/[0-9a-f-]{36}$/.test(u.pathname), { timeout: 15000 })
const campId = page.url().split('/').pop()
await tid(page, 'crm-campaign-recipient').first().waitFor({ timeout: 15000 })
const waC = await clickContact(page, tid(page, 'crm-campaign-recipient').first())
ok('envio manual: abre wa.me com a mensagem preenchida', decodeURIComponent(waC).includes('Oi, Diego! Volte à'), waC)
ok('contato da campanha registrado (com a campanha)', (await interactions('campaign', { campaign_id: campId })).length === 1)
const res = must(await owner.rpc('crm_campaign_results', { p_campaign: campId }), 'resultado')
ok('resultado da campanha: 1 contatado', res.contacted === 1 && res.buyers === 0, res)
await page.reload(); await tid(page, 'crm-campaign-results').waitFor({ timeout: 15000 })
ok('tela mostra 1 contatado e o destinatário como contatado', /Contatados 1\b/i.test(await text(page, 'crm-campaign-results')) && /contatado/.test(await text(page, 'crm-campaign-recipient')))
await page.screenshot({ path: `${OUT}/04-campanha.png`, fullPage: true })
// LGPD: sem autorização não há botão de envio de marketing
const noConsent = must(await owner.from('crm_campaigns').insert({ tenant_id: TID, name: `Todos CRM ${RUN}`, audience: 'all', message: 'Oi {{nome_cliente}}' }).select('id').single(), 'campanha todos')
await go(page, `/campanhas/${noConsent.id}`, 'crm-campaign-recipient')
const blockedRow = tid(page, 'crm-campaign-recipient').filter({ hasText: BRUNO })
ok('cliente sem autorização (LGPD) não recebe botão de envio', (await blockedRow.getByTestId('crm-contact-blocked').count()) === 1 && (await blockedRow.getByTestId('crm-contact').count()) === 0)

console.log('# Relatórios e configurações')
await go(page, '/relatorios', 'crm-rep-new')
ok('relatório: novos 2 e recuperados 1 no período', (await text(page, 'crm-rep-new')) === '2' && (await text(page, 'crm-rep-recovered')) === '1')
ok('evolução de 12 meses com dados', await has(page, 'crm-report-evolution'))
await page.screenshot({ path: `${OUT}/05-relatorios.png`, fullPage: true })
await go(page, '/configuracoes', 'crm-set-inactive_days')
await tid(page, 'crm-set-inactive_days').fill('3')
ok('valor fora da faixa bloqueia o salvamento', (await text(page, 'crm-set-error')).includes('Inativo') && await tid(page, 'crm-set-save').isDisabled())
await tid(page, 'crm-set-inactive_days').fill('90')
await tid(page, 'crm-set-save').click()
await page.waitForTimeout(1500)
ok('critério salvo no banco', must(await owner.from('crm_settings').select('inactive_days').eq('tenant_id', TID).single(), 'settings').inactive_days === 90)
await go(page, '', 'crm-kpi-inactive')
ok('com 90 dias, Diego (80 dias) deixa de ser inativo', (await text(page, 'crm-kpi-inactive')) === '0', await text(page, 'crm-kpi-inactive'))
must(await owner.from('crm_settings').update({ inactive_days: 60 }).eq('tenant_id', TID).select(), 'restaurar')

console.log('# Celular')
const pm = await session(qa, { width: 390, height: 844 })
for (const path of ['', '/clientes', `/clientes/${ana.id}`, '/campanhas/nova?publico=inactive', '/relatorios']) {
  await go(pm, path); await pm.waitForTimeout(800)
  const over = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  const culprit = over > 1 ? await pm.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
    .slice(-3).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`)) : []
  ok(`sem rolagem horizontal da página em ${path || '/'} (390 px)`, over <= 1, { over, culprit })
}
await pm.screenshot({ path: `${OUT}/06-celular.png`, fullPage: true })

console.log('# Permissões')
const pl = await session(limited)
await pl.goto(`${BASE}/app/${SLUG}`)
ok('perfil limitado vê o menu CONNECT CRM', await pl.getByRole('link', { name: 'CONNECT CRM' }).first().waitFor({ timeout: 20000 }).then(() => true, () => false))
await go(pl, `/clientes/${ana.id}`, 'crm-profile-name')
ok('sem crm.history: não vê pedidos nem produtos do cliente', !(await has(pl, 'crm-profile-orders')) && !(await has(pl, 'crm-profile-products')))
ok('sem crm.history: linha do tempo sem compras', !/Compra concluída|Pedido #/.test(flat(await tid(pl, 'crm-timeline').innerText().catch(() => ''))))
await go(pl, '/clientes', 'crm-customers-count')
ok('sem customers.create e crm.export: sem "Novo cliente" e sem exportar', (await pl.getByRole('button', { name: 'Novo cliente' }).count()) === 0 && (await pl.getByRole('button', { name: 'Exportar CSV' }).count()) === 0)
await go(pl, '/campanhas')
await pl.waitForTimeout(1000)
ok('sem crm.campaigns: sem "Nova campanha"', (await pl.getByRole('link', { name: 'Nova campanha' }).count()) === 0)
await go(pl, '/configuracoes')
ok('sem crm.settings: configurações só leitura', (await pl.getByText('Somente leitura').count()) === 1 && (await tid(pl, 'crm-set-save').count()) === 0)
ok('banco nega campanha, exportação, critérios e cadastro ao limitado', denied(await limitedC.from('crm_campaigns').insert({ tenant_id: TID, name: 'x', audience: 'all', message: 'x' }).select())
  && denied(await limitedC.rpc('crm_log_export', { p_tenant: TID, p_kind: 'customers', p_rows: 1 }))
  && (await limitedC.from('crm_settings').update({ inactive_days: 30 }).eq('tenant_id', TID).select()).data?.length === 0
  && denied(await limitedC.rpc('crm_save_customer', { p_tenant: TID, p_customer: null, p_name: 'Nao Pode', p_phone: '41999990000', p_email: null, p_birth_date: null, p_notes: null, p_tags: [], p_consent: false, p_allow_similar: false })))
const lp = must(await limitedC.rpc('crm_customer_profile', { p_customer: ana.id }), 'perfil limitado')
ok('RPC de perfil não devolve histórico sem crm.history', lp.history_allowed === false && !lp.orders && !lp.products && !lp.timeline.some((e) => ['order', 'delivered', 'cancelled', 'coupon_used'].includes(e.kind)), Object.keys(lp))
ok('limitado registra interação (crm.edit)', !denied(await limitedC.from('customer_interactions').insert({ tenant_id: TID, customer_id: ana.id, type: 'note', content: 'Nota do limitado',
  created_by: (await limitedC.auth.getUser()).data.user.id }).select()))

const pa = await session(attendant)
await pa.goto(`${BASE}/app/${SLUG}`)
await pa.waitForTimeout(2000)
ok('atendente (sem crm.view) não vê o menu', (await pa.getByRole('link', { name: 'CONNECT CRM' }).count()) === 0)
await pa.goto(`${CRM}/clientes/${ana.id}`)
await pa.waitForTimeout(2500)
ok('atendente: acesso direto negado e nada aparece', (await pa.getByText('Seu perfil não tem acesso a esta área').count()) > 0 && !flat(await pa.locator('body').innerText()).includes(ANA))
ok('atendente: RPCs do CRM negadas', denied(await attendantC.rpc('crm_dataset', { p_tenant: TID })) && denied(await attendantC.rpc('crm_customer_profile', { p_customer: ana.id })))

console.log('# Plano BASIC')
const pb = await session(basic)
await pb.goto(`${BASE}/app/${BASIC_SLUG}`)
await pb.waitForTimeout(2000)
const basicLink = pb.getByRole('link', { name: 'CONNECT CRM' }).first()
ok('BASIC: menu mostra CONNECT CRM bloqueado (cadeado "Recurso de outro plano", padrão do app)', (await basicLink.count()) === 1
  && (await basicLink.getByLabel('Recurso de outro plano').count()) === 1)
await pb.goto(`${BASE}/app/${BASIC_SLUG}/crm`)
ok('BASIC: tela mostra que o recurso é de outro plano', await pb.getByText('CONNECT CRM não está disponível no seu plano').waitFor({ timeout: 15000 }).then(() => true, () => false))
await pb.screenshot({ path: `${OUT}/07-basic.png` })
ok('BASIC: banco nega o módulo mesmo ao proprietário', denied(await basicOwner.rpc('crm_dataset', { p_tenant: TIDB }))
  && denied(await basicOwner.from('crm_campaigns').insert({ tenant_id: TIDB, name: 'x', audience: 'all', message: 'x' }).select())
  && denied(await basicOwner.rpc('crm_period', { p_tenant: TIDB, p_from: new Date(Date.now() - 864e5).toISOString(), p_to: new Date().toISOString() })))

console.log('# Isolamento entre lojas')
ok('outra loja: RPCs com ids desta loja são negadas', denied(await otherOwner.rpc('crm_dataset', { p_tenant: TID }))
  && denied(await otherOwner.rpc('crm_customer_profile', { p_customer: ana.id })) && denied(await otherOwner.rpc('crm_campaign_results', { p_campaign: campId }))
  && denied(await otherOwner.rpc('crm_product_buyers', { p_tenant: TID, p_product: P1.id })) && denied(await otherOwner.rpc('crm_log_export', { p_tenant: TID, p_kind: 'customers', p_rows: 1 }))
  && denied(await otherOwner.rpc('crm_save_customer', { p_tenant: TID, p_customer: ana.id, p_name: 'Invasor', p_phone: ana.phone, p_email: null, p_birth_date: null, p_notes: null, p_tags: [], p_consent: false, p_allow_similar: false })))
const cntOther = async (table) => (await otherOwner.from(table).select('*', { count: 'exact', head: true }).eq('tenant_id', TID)).count
ok('outra loja não lê campanhas, critérios nem interações desta', (await cntOther('crm_campaigns')) === 0 && (await cntOther('crm_settings')) === 0 && (await cntOther('customer_interactions')) === 0)
ok('campanha de outra loja não pode apontar cupom desta', denied(await otherOwner.from('crm_campaigns').insert({ tenant_id: TID2, name: 'x', audience: 'all', message: 'x', coupon_id: coupon.id }).select()))
const ds2 = must(await otherOwner.rpc('crm_dataset', { p_tenant: TID2 }), 'dataset outra')
ok('CRM da outra loja só tem o cliente dela', ds2.customers.length === 1 && ds2.customers[0].name === `Zeca Outra ${RUN}`)
const px = await session(other)
await px.goto(`${CRM}/clientes/${ana.id}`)
await px.waitForTimeout(3000)
ok('outra conta abrindo a URL desta loja não vê nada', !flat(await px.locator('body').innerText()).includes(ANA))

console.log('# Exclusão a pedido do titular (LGPD)')
await go(page, `/clientes/${eva.id}`, 'crm-profile-name')
await page.getByRole('button', { name: 'Excluir (LGPD)' }).click()
await page.getByRole('button', { name: 'Excluir dados' }).click()
await page.waitForURL((u) => u.pathname.endsWith('/crm/clientes'), { timeout: 15000 }).catch(() => {})
await page.waitForTimeout(800)
ok('perfil exclui o cliente pela erase_customer (cadastro e interações apagados)', (await owner.from('customers').select('id').eq('id', eva.id)).data?.length === 0
  && (await owner.from('customer_interactions').select('id').eq('customer_id', eva.id)).data?.length === 0 && !flat(await page.locator('main').innerText()).includes(EVA))
const er = must(await owner.from('audit_logs').select('action, after').eq('tenant_id', TID).eq('entity_id', eva.id), 'auditoria exclusão')
ok('exclusão auditada sem dados pessoais', er.length >= 1 && !JSON.stringify(er).includes(EVA) && !JSON.stringify(er).includes(eva.phone), er)

ok('nenhum erro de JavaScript nas páginas', errors.length === 0, errors.slice(0, 3))
await browser.close()
console.log(`\n${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
