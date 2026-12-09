// Testes ponta a ponta (parte 2) contra um Supabase REAL de homologação:
// entregas, financeiro, Realtime, Storage e matriz de papéis (gerente, atendente, cozinha, entregador).
// Uso: QA_USERS_FILE=/caminho/qa-users.json npm run test:e2e:ops   (rode antes `npm run test:e2e`)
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const owner = await login(qa.owner), staff = await login(qa.staff), admin = await login(qa.admin)
let courier
const anon = mk()

const ctx = (await owner.rpc('get_my_context')).data
const store = ctx.memberships.find((m) => m.base_role === 'owner' && m.slug.startsWith('qa-loja-'))
if (!store) { console.error('Rode antes npm run test:e2e (cria a loja de QA)'); process.exit(2) }
const tid = store.tenant_id, slug = store.slug
guardTenant(tid, slug)
const prod = (await owner.from('products').select('id, price').eq('tenant_id', tid).limit(1).single()).data

console.log('# Autenticação')
let r = await mk().auth.signInWithPassword({ email: qa.owner.email, password: qa.owner.password + 'x' })
ok('senha errada é recusada', !!r.error && !r.data.session)
const tmp = await login(qa.owner); r = await tmp.auth.refreshSession(); ok('renovação de sessão', !!r.data.session && !r.error, r.error?.message)
await tmp.auth.signOut({ scope: 'local' }); r = await tmp.rpc('get_my_context'); ok('após sair, sem identidade', !r.data?.user_id)
const g1 = await login(qa.courier), g2 = await login(qa.courier)
await g1.auth.signOut({ scope: 'global' }); r = await g2.auth.refreshSession(); ok('sair de todos os dispositivos revoga as outras sessões', !!r.error)
r = await anon.rpc('get_my_context'); ok('anon não tem contexto', !r.data?.user_id && (r.data?.memberships ?? []).length === 0, JSON.stringify(r.data ?? r.error))

courier = await login(qa.courier)
console.log('# Equipe: entregador')
const roles = (await owner.from('roles').select('id, base_role').eq('tenant_id', tid)).data
const courierRole = roles.find((x) => x.base_role === 'courier').id
r = await owner.rpc('add_member', { p_tenant: tid, p_email: qa.courier.email, p_role_id: courierRole, p_display_name: 'Entregador QA' })
ok('adiciona login de entregador', !r.error || /já/i.test(r.error.message), r.error?.message)
const member = (await owner.from('tenant_users').select('id').eq('tenant_id', tid).eq('user_id', (await courier.auth.getUser()).data.user.id).single()).data
const existing = (await owner.from('couriers').select('id').eq('tenant_id', tid).eq('tenant_user_id', member.id).maybeSingle()).data
r = await owner.rpc('upsert_courier', { p_tenant: tid, p_id: existing?.id ?? null, p_name: 'Entregador QA', p_phone: '41966665555', p_vehicle: 'moto', p_member: member.id, p_active: true })
ok('cadastra entregador vinculado', !r.error, r.error?.message)
const courierId = r.data ?? existing?.id
r = await owner.from('couriers').select('phone').eq('id', courierId).single(); ok('telefone do entregador com DDI', r.data?.phone === '5541966665555', r.data?.phone)
r = await staff.rpc('upsert_courier', { p_tenant: tid, p_id: null, p_name: 'X', p_phone: '1', p_vehicle: null, p_member: null, p_active: true }); ok('cozinha não cadastra entregador', !!r.error)

console.log('# Realtime')
const got = { owner: [], courier: [] }
const ownerRt = await login(qa.owner), courierRt = await login(qa.courier)
for (const [who, c] of [['owner', ownerRt], ['courier', courierRt]]) {
  c.realtime.setAuth((await c.auth.getSession()).data.session.access_token)
  // espera o "Subscribed to PostgreSQL" (só então as mudanças começam a chegar)
  await new Promise((res) => c.channel('o-' + who)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, (p) => got[who].push(p.new))
    .on('system', {}, (p) => p?.extension === 'postgres_changes' && p?.status === 'ok' && res())
    .subscribe())
}
const zone = (await owner.from('delivery_zones').insert({ tenant_id: tid, name: 'Centro QA', fee: 7 }).select().single()).data
ok('cria região de entrega', !!zone?.id)
r = await anon.rpc('place_order', { p_slug: slug, p_customer_name: 'Cliente Entrega', p_customer_phone: '41955554444', p_fulfillment: 'delivery', p_payment_method: 'cash', p_items: [{ product_id: prod.id, quantity: 1 }], p_address: { street: 'Rua QA', number: '10', neighborhood: 'Centro' }, p_zone_id: zone.id, p_change_for: 100, p_notes: null, p_coupon_code: null })
ok('pedido para entrega com taxa da região', !r.error && r.data?.public_token, r.error?.message)
const order = (await owner.from('orders').select('id, total, delivery_fee, number').eq('tenant_id', tid).eq('customer_name', 'Cliente Entrega').order('created_at', { ascending: false }).limit(1).single()).data
ok('total = produto + taxa', Number(order.total) === Number(prod.price) + 7 && Number(order.delivery_fee) === 7, JSON.stringify(order))
for (let i = 0; i < 20 && got.owner.length === 0; i++) await sleep(500)
ok('proprietário recebe o pedido em tempo real', got.owner.some((o) => o.id === order.id))
await sleep(1000); ok('entregador NÃO recebe pedidos em tempo real (sem orders.view)', got.courier.length === 0, got.courier.length)
await ownerRt.removeAllChannels(); await courierRt.removeAllChannels()

console.log('# Entrega sem GPS')
r = await owner.rpc('assign_delivery', { p_order: order.id, p_courier: courierId, p_fee: 5 }); ok('não atribui pedido pendente', !!r.error)
r = await owner.rpc('update_order_status', { p_order: order.id, p_status: 'confirmed', p_note: null }); ok('confirma', !r.error, r.error?.message)
r = await staff.rpc('assign_delivery', { p_order: order.id, p_courier: courierId, p_fee: 5 }); ok('cozinha não atribui entrega', !!r.error)
r = await owner.rpc('assign_delivery', { p_order: order.id, p_courier: courierId, p_fee: 5 }); ok('atribui ao entregador', !r.error, r.error?.message)
r = await courier.rpc('courier_my_deliveries', { p_tenant: tid }); const del = (r.data ?? []).find((d) => d.order?.number === order.number || d.order_number === order.number) ?? (r.data ?? [])[0]
ok('entregador vê a própria entrega (endereço e troco)', !!del && JSON.stringify(del).includes('Rua QA') && JSON.stringify(del).includes('100'), JSON.stringify(r.data ?? r.error).slice(0, 200))
r = await courier.from('orders').select('id').eq('tenant_id', tid); ok('entregador não lista pedidos da loja', (r.data ?? []).length === 0)
r = await courier.rpc('courier_update_delivery', { p_delivery: del?.id, p_status: 'delivered', p_note: null }); ok('não pula etapa (assigned → delivered)', !!r.error)
r = await staff.rpc('courier_update_delivery', { p_delivery: del?.id, p_status: 'picked_up', p_note: null }); ok('cozinha não atualiza entrega', !!r.error)
r = await courier.rpc('courier_update_delivery', { p_delivery: del?.id, p_status: 'picked_up', p_note: null }); ok('entregador: coletado', !r.error, r.error?.message)
r = await courier.rpc('courier_update_delivery', { p_delivery: del?.id, p_status: 'delivered', p_note: 'Entregue ao cliente' }); ok('entregador: entregue', !r.error, r.error?.message)
r = await owner.from('orders').select('status').eq('id', order.id).single(); ok('pedido marcado como entregue', r.data?.status === 'delivered', r.data?.status)
r = await owner.from('order_status_history').select('to_status').eq('order_id', order.id); ok('histórico de status registrado', (r.data ?? []).length >= 3, JSON.stringify(r.data))

console.log('# Financeiro')
r = await staff.rpc('set_order_payment', { p_order: order.id, p_status: 'paid', p_method: 'cash' }); ok('cozinha não registra pagamento', !!r.error)
r = await owner.rpc('set_order_payment', { p_order: order.id, p_status: 'paid', p_method: 'cash' }); ok('registra pagamento', !r.error, r.error?.message)
r = await owner.from('financial_transactions').select('amount, status, type').eq('order_id', order.id); ok('receita lançada automaticamente', r.data?.length === 1 && Number(r.data[0].amount) === Number(order.total) && r.data[0].status === 'confirmed', JSON.stringify(r.data))
r = await owner.rpc('set_order_payment', { p_order: order.id, p_status: 'paid', p_method: 'cash' })
r = await owner.from('financial_transactions').select('id').eq('order_id', order.id); ok('pagamento repetido não duplica receita', r.data?.length === 1)
const today = new Date().toISOString().slice(0, 10)
const ownerId = (await owner.auth.getUser()).data.user.id
r = await owner.from('financial_transactions').insert({ tenant_id: tid, type: 'expense', category: 'insumos', description: 'QA sem autor', amount: 1, status: 'pending', due_date: today })
ok('despesa sem autor é recusada (RLS)', !!r.error)
r = await owner.from('financial_transactions').insert({ created_by: ownerId, tenant_id: tid, type: 'expense', category: 'insumos', description: 'QA despesa', amount: 20, status: 'pending', due_date: today }).select().single()
ok('lança despesa', !r.error, r.error?.message); const exp = r.data
r = await owner.rpc('confirm_financial_transaction', { p_id: exp?.id }); ok('confirma despesa', !r.error, r.error?.message)
r = await owner.rpc('financial_summary', { p_tenant: tid, p_from: today, p_to: today })
ok('resumo: recebido e despesa conferem', Number(r.data?.income_confirmed) >= Number(order.total) && Number(r.data?.expense_confirmed) >= 20 && r.data?.level === 'basic', JSON.stringify(r.data ?? r.error).slice(0, 200))
r = await owner.rpc('report_sales', { p_tenant: tid, p_from: today, p_to: today }); ok('relatório básico; avançado bloqueado no BASIC', r.data?.advanced_available === false && r.data?.by_product == null, JSON.stringify(r.error))
r = await staff.rpc('financial_summary', { p_tenant: tid, p_from: today, p_to: today }); ok('cozinha sem financeiro', !!r.error)

console.log('# Storage')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
const path = `${tid}/qa-${Date.now()}.png`
r = await owner.storage.from('tenant-public').upload(path, png, { contentType: 'image/png' }); ok('proprietário envia imagem', !r.error, r.error?.message)
const pub = owner.storage.from('tenant-public').getPublicUrl(path).data.publicUrl
r = await fetch(pub); ok('imagem pública acessível', r.status === 200, r.status)
r = await staff.storage.from('tenant-public').upload(`${tid}/hack.png`, png, { contentType: 'image/png' }); ok('cozinha não envia imagem', !!r.error)
r = await anon.storage.from('tenant-public').upload(`${tid}/anon.png`, png, { contentType: 'image/png' }); ok('anon não envia imagem', !!r.error)
const sim = (await admin.rpc('get_my_context')).data.memberships.find((m) => m.is_test)?.tenant_id
guardTenant(sim, null)
r = await owner.storage.from('tenant-public').upload(`${sim}/x.png`, png, { contentType: 'image/png' }); ok('não envia para pasta de outra loja', !!r.error)
r = await owner.storage.from('tenant-public').upload(`${tid}/x.txt`, Buffer.from('oi'), { contentType: 'text/plain' }); ok('tipo de arquivo não-imagem recusado', !!r.error)
r = await owner.storage.from('tenant-public').remove([path]); ok('proprietário remove imagem', !r.error && r.data?.length === 1, JSON.stringify(r.error ?? r.data))

console.log('# Papéis (conta de teste por papel, função admin-test-users)')
const token = (await admin.auth.getSession()).data.session.access_token
const resp = await fetch(`${URL}/functions/v1/admin-test-users`, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ tenant_id: sim }) })
const users = resp.ok ? (await resp.json()).users : []; ok('contas por papel criadas no estabelecimento de teste', users.length === 4, resp.status)
const as = {}; for (const u of users) as[u.role] = await login({ email: u.email, password: u.password })
if (users.length === 4) {
  const perms = async (c) => (await c.rpc('get_my_permissions', { p_tenant: sim })).data ?? []
  const pm = await perms(as.manager), pa = await perms(as.attendant), pk = await perms(as.kitchen), pc = await perms(as.courier)
  ok('gerente: produtos e financeiro, sem gerir equipe/assinatura', pm.includes('products.edit') && pm.includes('financial.view') && !pm.includes('employees.manage') && !pm.includes('subscription.manage'))
  ok('atendente: pedidos, sem financeiro/cardápio', pa.includes('orders.create') && !pa.includes('financial.view') && !pa.includes('products.edit'))
  ok('cozinha: só produção', pk.length === 2 && pk.includes('kitchen.update'), JSON.stringify(pk))
  ok('entregador: só as próprias entregas', pc.length === 1 && pc[0] === 'deliveries.update_own', JSON.stringify(pc))
  r = await as.manager.from('categories').insert({ tenant_id: sim, name: 'Cat gerente' }).select(); ok('gerente cria categoria', !r.error, r.error?.message)
  r = await as.attendant.from('categories').insert({ tenant_id: sim, name: 'Cat atendente' }); ok('atendente não cria categoria', !!r.error)
  r = await as.attendant.rpc('financial_summary', { p_tenant: sim, p_from: today, p_to: today }); ok('atendente sem financeiro', !!r.error)
  r = await as.manager.rpc('request_plan_change', { p_tenant: sim, p_plan: (await admin.from('plans').select('id').eq('code', 'master').single()).data.id, p_cycle: 'monthly' }); ok('gerente não troca o plano', !!r.error)
  r = await as.manager.from('orders').select('id').eq('tenant_id', tid); ok('gerente de outra loja não vê pedidos da loja QA', (r.data ?? []).length === 0)
  r = await as.manager.rpc('admin_metrics'); ok('gerente sem acesso MASTER', !!r.error)
}
console.log(`\nAprovados: ${pass}  Falhas: ${fail}`)
process.exit(fail ? 1 : 0)
