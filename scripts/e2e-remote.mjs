// Testes ponta a ponta contra um projeto Supabase REAL (nunca produção com dados de clientes).
// Uso: QA_USERS_FILE=/caminho/qa-users.json node --env-file=.env.local scripts/e2e-remote.mjs
// qa-users.json: { "owner": {email,password}, "staff": {...}, "courier": {...}, "admin": {...} }
// (contas de QA confirmadas; "admin" precisa estar em platform_admins). Nunca versione esse arquivo.
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const URL = process.env.VITE_SUPABASE_URL, KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
if (!URL || !KEY || !process.env.QA_USERS_FILE) { console.error('Defina VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY e QA_USERS_FILE'); process.exit(2) }
const qa = JSON.parse(fs.readFileSync(process.env.QA_USERS_FILE, 'utf8'))
// Trava: estes testes só mexem em lojas de QA (slug qa-*/teste-*, criadas pelos próprios scripts). Nunca na morge.
const PROTECTED_TENANTS = new Set(['2ea6de69-6406-473a-b9bf-fef3956b01e7'])
const guardTenant = (id, slug) => {
  if (!id || PROTECTED_TENANTS.has(id) || slug === 'morge' || (slug && !/^(qa-|teste-)/.test(slug))) {
    console.error(`ABORTADO: loja fora do escopo de QA (${slug ?? id})`); process.exit(2)
  }
}
let pass = 0, fail = 0
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✔', name) } else { fail++; console.log('  ✘', name, extra ?? '') } }
const mk = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
async function login(u) { const c = mk(); const { error } = await c.auth.signInWithPassword(u); if (error) throw new Error(u.email + ': ' + error.message); return c }
const run = Date.now().toString(36)

console.log('# Auth')
const owner = await login(qa.owner); ok('login proprietário', true)
const staff = await login(qa.staff); const courier = await login(qa.courier); const admin = await login(qa.admin)
const anon = mk()

console.log('# Onboarding')
const slug = `qa-loja-${run}`
let r = await anon.rpc('check_slug_available', { p_slug: slug }); ok('anon checa slug', r.data === true, r.error?.message)
r = await anon.rpc('create_tenant', { p_name: 'X', p_slug: slug + 'x', p_whatsapp: null, p_plan_code: null }); ok('anon não cria tenant', !!r.error)
r = await owner.rpc('create_tenant', { p_name: 'QA Loja ' + run, p_slug: slug, p_whatsapp: '41999990000', p_plan_code: 'basic' })
ok('proprietário cria tenant (BASIC trial)', !r.error && r.data, r.error?.message)
const tid = r.data
guardTenant(tid, slug)
r = await owner.rpc('get_my_context'); const mem = r.data?.memberships?.find((m) => m.tenant_id === tid)
ok('contexto lista membership owner', mem?.base_role === 'owner', JSON.stringify(r.data ?? r.error))
r = await owner.rpc('get_subscription_overview', { p_tenant: tid }); ok('assinatura em trial', r.data?.subscription?.status === 'trialing', JSON.stringify(r.error ?? r.data?.subscription?.status))
r = await owner.rpc('get_my_entitlements', { p_tenant: tid })
const ent = Object.fromEntries((r.data ?? []).map((e) => [e.feature_key, e]))
ok('BASIC: CRM bloqueado', ent.crm && !ent.crm.enabled, JSON.stringify(ent.crm ?? r.error))
ok('BASIC: limite 80 produtos', ent.max_products?.limit_value === 80, JSON.stringify(ent.max_products))

console.log('# Cardápio (RLS)')
r = await owner.from('categories').insert({ tenant_id: tid, name: 'Pizzas' }).select().single(); ok('cria categoria', !r.error, r.error?.message)
const cat = r.data?.id
r = await owner.from('products').insert({ tenant_id: tid, category_id: cat, name: 'Margherita', price: 49.9 }).select().single(); ok('cria produto', !r.error, r.error?.message)
const prod = r.data?.id
r = await owner.from('tenant_settings').update({ is_open_override: true }).eq('tenant_id', tid).select(); ok('abre a loja', !r.error && r.data?.length === 1, r.error?.message ?? JSON.stringify(r.data))

console.log('# Vitrine pública (anon)')
r = await anon.from('products').select('*').eq('tenant_id', tid); ok('anon não lê tabela products', (r.data ?? []).length === 0)
r = await anon.rpc('get_storefront', { p_slug: slug }); ok('anon vê vitrine', r.data?.tenant?.slug === slug, r.error?.message)
const items = [{ product_id: prod, quantity: 2 }]
r = await anon.rpc('quote_order', { p_slug: slug, p_items: items, p_fulfillment: 'pickup', p_zone_id: null, p_coupon_code: null })
ok('cotação calcula total no servidor', Number(r.data?.total) === 99.8, JSON.stringify(r.data ?? r.error))
r = await anon.rpc('place_order', { p_slug: slug, p_customer_name: 'Cliente QA', p_customer_phone: '(41) 98888-7777', p_fulfillment: 'pickup', p_payment_method: 'pix', p_items: items, p_address: null, p_zone_id: null, p_change_for: null, p_notes: null, p_coupon_code: null })
ok('pedido gravado ANTES do WhatsApp', !r.error && r.data?.public_token, r.error?.message)
const token = r.data?.public_token
ok('mensagem WhatsApp gerada (número com DDI 55)', typeof r.data?.whatsapp_message === 'string' && r.data.whatsapp_number === '5541999990000', r.data?.whatsapp_number)
r = await anon.rpc('mark_whatsapp_opened', { p_token: token }); ok('marca WhatsApp aberto', !r.error, r.error?.message)
r = await anon.rpc('get_order_public', { p_token: token }); ok('acompanhamento público', r.data?.status === 'pending', JSON.stringify(r.data ?? r.error))
r = await anon.rpc('place_order', { p_slug: slug, p_customer_name: 'Cliente Dois', p_customer_phone: '41988887777', p_fulfillment: 'pickup', p_payment_method: 'pix', p_items: [{ product_id: prod, quantity: 1, unit_price: 0.01 }], p_address: null, p_zone_id: null, p_change_for: null, p_notes: null, p_coupon_code: null })
ok('preço do cliente ignorado', !r.error, r.error?.message)

console.log('# Painel de pedidos')
r = await owner.from('orders').select('id, number, total, status, whatsapp_opened_at').eq('tenant_id', tid).order('number')
ok('proprietário vê pedidos', r.data?.length === 2 && Number(r.data[0].total) === 99.8, JSON.stringify(r.data ?? r.error))
const order1 = r.data?.[0]?.id
ok('whatsapp_opened_at gravado', !!r.data?.[0]?.whatsapp_opened_at)
r = await owner.rpc('update_order_status', { p_order: order1, p_status: 'confirmed', p_note: null }); ok('confirma pedido', !r.error, r.error?.message)
r = await owner.rpc('dashboard_summary', { p_tenant: tid }); ok('dashboard', r.data?.today_orders === 2, JSON.stringify(r.data ?? r.error))
r = await owner.rpc('crm_segments', { p_tenant: tid }); ok('BASIC: CRM negado (P0403)', r.error?.code === 'P0403', JSON.stringify(r.error))

console.log('# Funcionários e permissões')
r = await owner.from('roles').select('id, key, base_role').eq('tenant_id', tid)
const kitchenRole = r.data?.find((x) => x.base_role === 'kitchen')?.id
ok('papéis do sistema criados', !!kitchenRole, JSON.stringify(r.data ?? r.error))
r = await owner.rpc('add_member', { p_tenant: tid, p_email: qa.staff.email, p_role_id: kitchenRole, p_display_name: 'Cozinha QA' })
ok('adiciona funcionário (cozinha)', !r.error, r.error?.message)
r = await staff.rpc('kitchen_queue', { p_tenant: tid }); ok('cozinha vê fila', !r.error && Array.isArray(r.data), r.error?.message)
r = await staff.from('financial_transactions').select('*').eq('tenant_id', tid); ok('cozinha não vê financeiro', (r.data ?? []).length === 0 && !(r.data?.length))
r = await staff.rpc('dashboard_summary', { p_tenant: tid }); ok('cozinha sem dashboard (42501)', r.error?.code === '42501', JSON.stringify(r.error))
r = await staff.from('products').update({ price: 1 }).eq('id', prod).select(); ok('cozinha não altera preço', (r.data ?? []).length === 0)
r = await staff.rpc('update_order_status', { p_order: order1, p_status: 'preparing', p_note: null }); ok('cozinha avança produção', !r.error, r.error?.message)

console.log('# Isolamento entre tenants')
r = await courier.from('orders').select('id').eq('tenant_id', tid); ok('outro usuário não vê pedidos', (r.data ?? []).length === 0)
r = await courier.from('products').insert({ tenant_id: tid, name: 'Hack', price: 1 }); ok('outro usuário não insere produto', !!r.error)
r = await courier.rpc('get_subscription_overview', { p_tenant: tid }); ok('outro usuário não vê assinatura', !!r.error)
r = await courier.rpc('sim_create_tenant', { p_name: 'x', p_plan_code: 'basic' }); ok('não-admin não usa simulador', !!r.error)

console.log('# Plataforma (MASTER) e simulador')
r = await admin.rpc('admin_metrics'); ok('admin métricas', !r.error, r.error?.message)
r = await owner.rpc('admin_metrics'); ok('proprietário sem acesso MASTER', !!r.error)
r = await admin.rpc('sim_create_tenant', { p_name: 'QA Sim ' + run, p_plan_code: 'basic' }); ok('simulador cria tenant de teste', !r.error, r.error?.message)
const sim = r.data
guardTenant(sim, null)
r = await admin.rpc('sim_fill_products', { p_tenant: sim, p_count: 85 }); ok('limite BASIC (80) bloqueia no 81º', r.data?.blocked === true && r.data?.created === 80 && r.data?.detail?.code === 'limit_reached', JSON.stringify(r.error ?? r.data))
const proId = (await admin.from('plans').select('id').eq('code', 'pro').single()).data.id
r = await admin.rpc('request_plan_change', { p_tenant: sim, p_plan: proId, p_cycle: 'monthly' })
ok('troca no trial aplica sem cobrança', r.data?.applied === true, JSON.stringify(r.data ?? r.error))
const ents = async () => Object.fromEntries(((await admin.rpc('admin_tenant_entitlements', { p_tenant: sim })).data?.effective ?? []).map((e) => [e.feature_key, e]))
ok('PRO (trial) libera CRM', (await ents()).crm?.enabled === true)
r = await admin.rpc('sim_time_travel', { p_tenant: sim, p_target: 'trial_end' }); ok('time travel: fim do trial', !r.error, r.error?.message)
r = await admin.rpc('get_subscription_overview', { p_tenant: sim }); const st = r.data?.subscription?.status
ok('trial vencido sem pagamento não fica ativo', st && st !== 'active' && st !== 'trialing', st)
ok('CRM bloqueado após trial vencido', (await ents()).crm?.enabled !== true)
r = await admin.rpc('request_plan_change', { p_tenant: sim, p_plan: proId, p_cycle: 'monthly' })
if (r.error && /plano atual/i.test(r.error.message)) r = await admin.rpc('request_renewal', { p_tenant: sim })
ok('gera checkout para pagar', !r.error && r.data?.checkout_id, JSON.stringify(r.data ?? r.error))
r = await admin.from('billing_checkouts').select('id, status, provider, amount').eq('id', r.data?.checkout_id).single()
ok('checkout pendente via simulador', r.data?.status === 'pending' && r.data?.provider === 'simulator', JSON.stringify(r.data ?? r.error))
r = await admin.rpc('sim_approve_checkout', { p_checkout: r.data?.id }); ok('aprova pagamento simulado', !r.error, r.error?.message)
r = await admin.rpc('get_subscription_overview', { p_tenant: sim }); ok('assinatura ativa após pagamento', r.data?.subscription?.status === 'active', r.data?.subscription?.status)
ok('PRO pago libera CRM', (await ents()).crm?.enabled === true)
r = await admin.rpc('sim_time_travel', { p_tenant: sim, p_target: 'period_end' }); ok('time travel: fim do período', !r.error, r.error?.message)
r = await admin.rpc('sim_reset_tenant', { p_tenant: sim }); ok('reset do simulador', !r.error, r.error?.message)
r = await admin.rpc('sim_time_travel', { p_tenant: tid, p_target: 'period_end' }); ok('simulador recusa tenant real', !!r.error)

if (process.env.E2E_OUT) fs.writeFileSync(process.env.E2E_OUT, JSON.stringify({ tid, slug, sim, token }))
console.log(`\nAprovados: ${pass}  Falhas: ${fail}`)
process.exit(fail ? 1 : 0)
