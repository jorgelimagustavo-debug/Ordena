// Ponte ORDENA → n8n (servidor). O app só avisa QUE algo aconteceu e manda uma referência (token do pedido, id do
// pedido ou id do vínculo da equipe); esta função confere quem chamou, relê o fato no banco, monta o evento com a lista
// fechada de campos (_shared/n8n.ts), assina com HMAC e envia ao n8n com prazo curto, sem bloquear o app.
//
// Segredos (somente aqui, nunca no frontend): N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET; opcionais N8N_EVENTS, N8N_TIMEOUT_MS.
// Sem eles a função responde 204 na hora, sem ler o banco e sem nenhuma requisição externa.
// Resposta: 202 para qualquer aviso bem formado (enviado, ignorado ou bloqueado), para não revelar o motivo a quem chama.
import { cors, handler, json, requireUser, serviceClient } from '../_shared/http.ts'
import { bridgeConfig, buildEvent, deliver, isTestTenant, type BridgeEvent, type EventType } from '../_shared/n8n.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ORDER_WINDOW_MS = 15 * 60_000 // pedido criado há no máximo 15 min
const STATUS_WINDOW_MS = 5 * 60_000 // última transição feita há no máximo 5 min, pelo próprio chamador
const ACCESS_WINDOW_MS = 15 * 60_000 // vínculo criado há no máximo 15 min, pelo próprio chamador
const recent = (at: string | null | undefined, ms: number) => !!at && Date.now() - new Date(at).getTime() <= ms

type Svc = SupabaseClient
async function liveTenant(svc: Svc, id: string) {
  const { data } = await svc.from('tenants').select('id,slug,is_test,status').eq('id', id).maybeSingle()
  // lojas de teste e lojas fora do ar nunca chegam ao n8n
  return data && data.status === 'active' && !isTestTenant(data) ? { id: data.id as string, slug: data.slug as string } : null
}

async function orderCreated(svc: Svc, token: unknown): Promise<BridgeEvent | null> {
  if (typeof token !== 'string' || !UUID.test(token)) return null
  const { data: o } = await svc.from('orders').select('id,tenant_id,fulfillment,payment_method,source,created_at').eq('public_token', token).maybeSingle()
  if (!o || o.source !== 'storefront' || !recent(o.created_at, ORDER_WINDOW_MS)) return null
  const tenant = await liveTenant(svc, o.tenant_id)
  if (!tenant) return null
  const { data: items } = await svc.from('order_items').select('quantity').eq('tenant_id', o.tenant_id).eq('order_id', o.id)
  const items_count = (items ?? []).reduce((n, i) => n + Number(i.quantity ?? 0), 0)
  return buildEvent('order.created', { tenant, order: { id: o.id, fulfillment: o.fulfillment, payment_method: o.payment_method, items_count, created_at: o.created_at } })
}

async function statusChanged(req: Request, svc: Svc, orderId: unknown): Promise<BridgeEvent | null> {
  if (typeof orderId !== 'string' || !UUID.test(orderId)) return null
  const { sb, user } = await requireUser(req)
  // lido com a identidade de quem chamou: só aparece se a pessoa enxerga o pedido (RLS)
  const { data: o } = await sb.from('orders').select('id,tenant_id').eq('id', orderId).maybeSingle()
  if (!o) return null
  const { data: h } = await svc.from('order_status_history').select('id,from_status,to_status,changed_by,created_at')
    .eq('tenant_id', o.tenant_id).eq('order_id', o.id).order('id', { ascending: false }).limit(1).maybeSingle()
  if (!h || !h.from_status || h.changed_by !== user.id || !recent(h.created_at, STATUS_WINDOW_MS)) return null
  const tenant = await liveTenant(svc, o.tenant_id)
  if (!tenant) return null
  return buildEvent('order.status_changed', { tenant, order: { id: o.id }, from: h.from_status, to: h.to_status, changed_at: h.created_at, history_id: h.id })
}

async function accessCreated(req: Request, svc: Svc, memberId: unknown): Promise<BridgeEvent | null> {
  if (typeof memberId !== 'string' || !UUID.test(memberId)) return null
  const { sb, user } = await requireUser(req)
  const { data: m } = await svc.from('tenant_users').select('id,tenant_id,user_id,role_id,status,created_by,created_at').eq('id', memberId).maybeSingle()
  if (!m || m.status !== 'active' || m.created_by !== user.id || !recent(m.created_at, ACCESS_WINDOW_MS)) return null
  const perms = await sb.rpc('get_my_permissions', { p_tenant: m.tenant_id })
  if (!(perms.data as string[] | null)?.includes('employees.manage')) return null
  const tenant = await liveTenant(svc, m.tenant_id)
  if (!tenant) return null
  const { data: role } = await svc.from('roles').select('base_role').eq('tenant_id', m.tenant_id).eq('id', m.role_id).maybeSingle()
  // convite pendente = conta ainda sem e-mail confirmado (criada pelo staff-invite); nenhum dado da conta sai daqui
  const { data: acc } = await svc.auth.admin.getUserById(m.user_id)
  const kind = acc?.user?.email_confirmed_at ? 'existing_account' : 'invite'
  return buildEvent('staff.access_created', { tenant, role: role?.base_role, kind, created_at: m.created_at, member_id: m.id })
}

const BUILDERS: Record<EventType, (req: Request, svc: Svc, body: Record<string, unknown>) => Promise<BridgeEvent | null>> = {
  'order.created': (_r, svc, b) => orderCreated(svc, b.token),
  'order.status_changed': (r, svc, b) => statusChanged(r, svc, b.order_id),
  'staff.access_created': (r, svc, b) => accessCreated(r, svc, b.member_id),
}

// Em produção o envio continua depois da resposta (EdgeRuntime.waitUntil); fora dela, espera no máximo o prazo do envio.
function background(p: Promise<unknown>): Promise<unknown> | undefined {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
  if (rt?.waitUntil) { rt.waitUntil(p); return undefined }
  return p
}

Deno.serve(handler(async (req) => {
  const cfg = bridgeConfig((k) => Deno.env.get(k))
  if (!cfg.enabled) return new Response(null, { status: 204, headers: cors(req) })
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const type = body?.type as EventType
  if (!body || !(type in BUILDERS)) return json(req, { error: 'Aviso inválido' }, 400)
  if (!cfg.events.has(type)) return new Response(null, { status: 202, headers: cors(req) })
  let event: BridgeEvent | null = null
  try { event = await BUILDERS[type](req, serviceClient(), body) } catch { event = null } // não autenticado, campo inválido: ignora
  if (event) {
    const ev = event
    // log sem dados do evento: só o tipo e o resultado
    await background(deliver(cfg, ev).then((r) => console.log(JSON.stringify({ n8n: r.status, http: r.http ?? null, type: ev.type }))))
  }
  return new Response(null, { status: 202, headers: cors(req) })
}))
