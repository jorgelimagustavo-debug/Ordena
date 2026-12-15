import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useBusy } from '@/lib/useBusy'
import { dateTime, DELIVERY_STATUS, money, ORDER_STATUS } from '@/lib/format'
import { Link } from 'react-router-dom'
import { Bike, Route, UserRound } from 'lucide-react'
import { fmtPhone } from '@/lib/ticket'
import { Badge, Button, buttonClass, Card, Checkbox, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, StaleDataAlert, Table } from '@/components/ui'
import { FeatureGate, LimitMeter, useAction } from '@/components/gates'
import { RUN_SELECT, type RunRow } from '@/components/DeliveryRuns'

interface Courier { id: string; name: string; phone: string | null; vehicle: string | null; is_active: boolean; tenant_user_id: string | null }
type DRow = { id: string; status: string; courier_id: string; assigned_at: string; run_id?: string | null; run_position?: number | null }
interface DOrder { id: string; number: number; customer_name: string; address: Record<string, string> | null; total: number; status: string; created_at: string
  // 1-para-1 (order_id único): o PostgREST devolve objeto; aceita lista por segurança
  deliveries: DRow | DRow[] | null }


export default function Deliveries() {
  return <FeatureGate feature="delivery_management" permission="deliveries.view"><DeliveriesInner /></FeatureGate>
}

function DeliveriesInner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const couriers = useData<Courier[]>(() => supabase.from('couriers').select('*').eq('tenant_id', tid).order('name'), [tid])
  const orders = useData<DOrder[]>(() => supabase.from('orders').select('id, number, customer_name, address, total, status, created_at, deliveries(id, status, courier_id, assigned_at, run_id, run_position)')
    .eq('tenant_id', tid).eq('fulfillment', 'delivery').in('status', ['confirmed', 'preparing', 'ready', 'out_for_delivery']).order('created_at'), [tid])
  const members = useData<{ id: string; display_name: string | null; roles: { base_role: string; name: string } }[]>(() =>
    supabase.from('tenant_users').select('id, display_name, roles(base_role, name)').eq('tenant_id', tid).eq('status', 'active'), [tid])
  // saídas ativas (0036/0037; montagem e despacho ficam na Central de Despacho); RLS: deliveries.view
  const runs = useData<RunRow[]>(() => supabase.from('delivery_runs').select(RUN_SELECT).eq('tenant_id', tid).in('status', ['open', 'dispatched', 'partial']).order('created_at'), [tid])
  const [edit, setEdit] = useState<Partial<Courier> | null>(null)
  // uma ação por vez (atribuir, salvar entregador), com tempo limite (lib/useBusy)
  const { busy, run: once, blocked } = useBusy()

  useEffect(() => {
    const ch = supabase.channel(`deliv-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${tid}` }, () => { orders.reload(); runs.reload() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_runs', filter: `tenant_id=eq.${tid}` }, () => { orders.reload(); runs.reload() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tid, orders.reload, runs.reload])

  async function saveCourier() {
    if (!edit) return
    const r = await once('courier', () => run(() => supabase.rpc('upsert_courier', { p_tenant: tid, p_id: edit.id ?? null, p_name: edit.name, p_phone: edit.phone ?? null,
      p_vehicle: edit.vehicle ?? null, p_member: edit.tenant_user_id || null, p_active: edit.is_active ?? true }), 'Entregador salvo'))
    if (r) { setEdit(null); couriers.reload(); t.reload() }
  }

  const active = (couriers.data ?? []).filter((c) => c.is_active)
  const activeRuns = new Map((runs.data ?? []).map((r) => [r.id, r]))
  const one = (o: DOrder) => (Array.isArray(o.deliveries) ? o.deliveries[0] : o.deliveries)
  // prontos para sair: entrega Pronta, fora de saída ativa e ainda não retirada
  const ready = (orders.data ?? []).filter((o) => {
    const d = one(o)
    return o.status === 'ready' && d?.status !== 'picked_up' && !(d?.run_id && activeRuns.has(d.run_id))
  })
  // erro de carga (A1): sem dados, o erro aparece no lugar da lista; com dados antigos, um aviso no topo
  const stale = [orders, runs, couriers].filter((q) => q.error && q.data)
  const retry = () => Promise.all([orders.reload(), runs.reload(), couriers.reload()])
  return (
    <div className="space-y-6">
      <PageHeader title="Entregas" actions={<><LimitMeter limitKey="max_couriers" />
        {t.can('couriers.manage') && <Button onClick={() => setEdit({ is_active: true })}>Novo entregador</Button>}</>} />
      {stale.length > 0 && <StaleDataAlert title="Não foi possível atualizar as entregas" message={stale[0].error} onRetry={retry} />}
      <Card title={<span className="flex items-center gap-2"><Route className="size-4" aria-hidden />Saídas em lote</span>}
        actions={<Link to="../despacho" className={buttonClass('secondary')}>Abrir a Central de Despacho</Link>}>
        {(runs.error && !runs.data) || (orders.error && !orders.data)
          ? <LoadError title="Não foi possível carregar as saídas" message={runs.error ?? orders.error} onRetry={retry} /> : <>
        <p className="text-sm text-stone-700">
          <span className="tabular font-semibold">{ready.length}</span> {ready.length === 1 ? 'pedido pronto' : 'pedidos prontos'} para sair ·{' '}
          <span className="tabular font-semibold">{(runs.data ?? []).filter((r) => r.status === 'open').length}</span> em montagem ·{' '}
          <span className="tabular font-semibold">{(runs.data ?? []).filter((r) => r.status === 'dispatched').length}</span> na rua ·{' '}
          <span className="tabular font-semibold">{(runs.data ?? []).filter((r) => r.status === 'partial').length}</span> com pendência
        </p>
        </>}
        <p className="mt-1 text-xs text-stone-500">Montar, conferir, despachar e resolver pendências das saídas (LOTE) fica na Central de Despacho. Aqui você atribui entregas uma a uma e cadastra entregadores.</p>
      </Card>
      <Card title="Pedidos para entrega">
        {orders.loading && !orders.data ? <SkeletonList rows={3} label="Carregando entregas…" />
          : orders.error && !orders.data ? <LoadError title="Não foi possível carregar as entregas" message={orders.error} onRetry={retry} />
          : !orders.data?.length ? <Empty icon={Bike} title="Nenhuma entrega pendente">Pedidos de entrega confirmados aparecem aqui para você atribuir a um entregador.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {orders.data.map((o) => {
              const d = one(o)
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span className="w-14 font-semibold">#{o.number}</span>
                  <span className="min-w-40 flex-1">{o.customer_name}<span className="block text-xs text-stone-500">{[o.address?.street, o.address?.number, o.address?.neighborhood].filter(Boolean).join(', ')}</span></span>
                  <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
                  {d && <Badge tone={DELIVERY_STATUS[d.status]?.tone ?? 'sky'}>{DELIVERY_STATUS[d.status]?.label ?? d.status} · {couriers.data?.find((c) => c.id === d.courier_id)?.name}</Badge>}
                  {d?.run_id && activeRuns.has(d.run_id) && <Badge tone="violet">{activeRuns.get(d.run_id)?.code ?? 'Saída'} · parada {d.run_position}</Badge>}
                  {t.can('deliveries.manage') && (o.status !== 'out_for_delivery' || d?.status === 'failed') && (
                    <Select aria-label={`Entregador do pedido ${o.number}`} className="w-48" value={d?.status === 'failed' ? '' : d?.courier_id ?? ''} disabled={blocked()}
                      aria-busy={busy === `${o.id}:assign` || undefined}
                      onChange={(e) => { const courier = e.target.value; if (courier) void once(`${o.id}:assign`, async () => {
                        try { await run(() => supabase.rpc('assign_delivery', { p_order: o.id, p_courier: courier }), 'Entrega atribuída') } finally { await orders.reload() } }) }}>
                      <option value="">{d?.status === 'failed' ? 'Reatribuir entregador…' : 'Atribuir entregador…'}</option>
                      {active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                  )}
                  <span className="tabular w-20 text-right">{money(o.total)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      <Card title="Entregadores">
        {couriers.loading && !couriers.data ? <SkeletonList rows={2} label="Carregando entregadores…" />
          : couriers.error && !couriers.data ? <LoadError title="Não foi possível carregar os entregadores" message={couriers.error} onRetry={couriers.reload} />
          : !couriers.data?.length ? <Empty icon={UserRound} title="Nenhum entregador cadastrado"
          action={t.can('couriers.manage') ? <Button variant="secondary" onClick={() => setEdit({ is_active: true })}>Cadastrar entregador</Button> : undefined}>Cadastre quem faz as entregas. Com um login de Entregador, a pessoa vê só as próprias entregas no celular.</Empty> : (
          <Table head={['Nome', 'Telefone', 'Veículo', 'Login', 'Status', '']}>
            {couriers.data.map((c) => (
              <tr key={c.id}><td className="px-3 py-2">{c.name}</td><td className="px-3 py-2 tabular">{c.phone ? fmtPhone(c.phone) : '—'}</td><td className="px-3 py-2">{c.vehicle ?? '—'}</td>
                <td className="px-3 py-2">{c.tenant_user_id ? <Badge tone="green">com acesso</Badge> : <Badge>sem login</Badge>}</td>
                <td className="px-3 py-2">{c.is_active ? <Badge tone="green">ativo</Badge> : <Badge>inativo</Badge>}</td>
                <td className="px-3 py-2 text-right">{t.can('couriers.manage') && <Button variant="ghost" onClick={() => setEdit(c)}>Editar</Button>}</td></tr>
            ))}
          </Table>
        )}
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Editar entregador' : 'Novo entregador'} footer={<Button loading={busy === 'courier'} onClick={saveCourier}>Salvar</Button>}>
          <Field label="Nome"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Telefone"><Input inputMode="tel" autoComplete="tel" value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
          <Field label="Veículo"><Input value={edit.vehicle ?? ''} onChange={(e) => setEdit({ ...edit, vehicle: e.target.value })} /></Field>
          <Field label="Login do entregador" hint="Membro da equipe com papel Entregador. Ele verá somente as entregas atribuídas a ele.">
            <Select value={edit.tenant_user_id ?? ''} onChange={(e) => setEdit({ ...edit, tenant_user_id: e.target.value || null })}>
              <option value="">Sem login</option>
              {members.data?.filter((m) => m.roles.base_role === 'courier' || m.roles.base_role === 'custom').map((m) =>
                <option key={m.id} value={m.id}>{m.display_name ?? m.id.slice(0, 8)} ({m.roles.name})</option>)}
            </Select>
          </Field>
          <Checkbox label="Ativo" checked={edit.is_active ?? true} onChange={(v) => setEdit({ ...edit, is_active: v })} />
        </Modal>
      )}
      <p className="text-xs text-stone-500">Atualizado {dateTime(new Date().toISOString())}. Rastreamento por GPS não faz parte desta versão.</p>
    </div>
  )
}
