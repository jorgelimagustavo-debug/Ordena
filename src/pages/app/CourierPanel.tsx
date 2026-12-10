import { useEffect } from 'react'
import { Banknote, Bike, MapPin, MessageSquareWarning, PackageCheck, Phone } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, DELIVERY_STATUS, money, PAYMENT_METHODS } from '@/lib/format'
import { fmtPhone, telHref } from '@/lib/ticket'
import { addressLine, changeToBring } from '@/lib/orderQueue'
import { Badge, Button, buttonClass, cn, confirmAction, Empty, PageHeader, SkeletonList } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface MyDelivery { id: string; status: string; fee: number; assigned_at: string; delivered_at: string | null
  order: { number: number; customer_name: string; customer_phone: string; address: Record<string, string> | null; total: number
    payment_method: string; payment_status: string; change_for: number | null; notes: string | null; status: string } }

export default function CourierPanel() {
  return <FeatureGate feature="delivery_management" permission="deliveries.update_own"><CourierInner /></FeatureGate>
}

function CourierInner() {
  const t = useTenant()
  const run = useAction()
  const { data, loading, error, reload } = useData<MyDelivery[]>(() => supabase.rpc('courier_my_deliveries', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  useEffect(() => {
    // RLS: o entregador só recebe eventos das próprias entregas
    const ch = supabase.channel(`courier-${t.tenant.tenant_id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => reload()).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [t.tenant.tenant_id, reload])

  const update = async (id: string, status: string, msg: string) => { await run(() => supabase.rpc('courier_update_delivery', { p_delivery: id, p_status: status }), msg); reload() }
  async function notDelivered(d: MyDelivery) {
    // o servidor marca a entrega como não entregue e não mexe no pedido: a loja decide o que fazer
    const yes = await confirmAction({ title: `Registrar o pedido #${d.order.number} como não entregue?`, tone: 'danger',
      message: 'A entrega sai da sua lista e aparece como "Não entregue" para a loja decidir o que fazer. Não dá para desfazer por aqui.',
      confirmLabel: 'Registrar não entregue', cancelLabel: 'Voltar' })
    if (yes) await update(d.id, 'failed', 'Registrado como não entregue')
  }
  const open = (data ?? []).filter((d) => ['assigned', 'picked_up'].includes(d.status))
  const done = (data ?? []).filter((d) => !['assigned', 'picked_up'].includes(d.status))

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Minhas entregas" subtitle={open.length ? `${open.length} em andamento` : undefined} />
      {loading && !data ? <SkeletonList rows={2} label="Carregando suas entregas…" />
        : error && !data ? <Empty title="Não foi possível carregar suas entregas" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
        : !open.length ? <Empty icon={Bike} title="Nenhuma entrega atribuída a você">Quando a loja passar uma entrega para você, ela aparece aqui na hora.</Empty>
        : (
          <ul className="space-y-4">
            {open.map((d) => {
              const a = d.order.address ?? {}
              const addr = addressLine(a)
              const paid = d.order.payment_status === 'paid'
              const change = changeToBring(d.order)
              const tel = telHref(d.order.customer_phone)
              return (
                <li key={d.id} aria-label={`Entrega do pedido #${d.order.number}`} className="rounded-card border border-line bg-white p-4 shadow-e1">
                  <div className="flex items-center justify-between gap-2"><span className="text-2xl font-bold tabular">#{d.order.number}</span>
                    <Badge tone={d.status === 'picked_up' ? 'sky' : 'amber'}>{d.status === 'picked_up' ? 'Em rota' : 'Retirar no balcão'}</Badge></div>
                  <p className="mt-1 text-lg font-semibold">{d.order.customer_name}</p>
                  {addr && <p className="mt-1 text-base text-stone-700">{addr}</p>}
                  {a.reference && <p className="text-sm text-stone-500">Referência: {a.reference}</p>}

                  <div className={cn('mt-3 rounded-control p-3 text-sm', paid ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800')}>
                    <p className="flex items-center gap-2 font-semibold"><Banknote className="size-4" aria-hidden />
                      {paid ? 'Já pago: não cobrar' : <>Cobrar <span className="tabular">{money(d.order.total)}</span> · {PAYMENT_METHODS[d.order.payment_method] ?? d.order.payment_method}</>}</p>
                    {!paid && change && <p className="mt-0.5 pl-6">Troco para {money(d.order.change_for)}: levar <strong className="tabular">{money(change)}</strong></p>}
                  </div>
                  {d.order.notes && <p className="mt-2 flex gap-2 rounded-control bg-stone-50 p-2 text-sm"><MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />{d.order.notes}</p>}

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {addr && <a className={buttonClass('secondary', 'min-h-12')} href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer">
                      <MapPin className="size-4" aria-hidden />Abrir no mapa</a>}
                    {tel && <a className={buttonClass('secondary', 'min-h-12')} href={tel} aria-label={`Ligar para ${fmtPhone(d.order.customer_phone)}`}>
                      <Phone className="size-4" aria-hidden /><span className="tabular">{fmtPhone(d.order.customer_phone)}</span></a>}
                  </div>
                  <div className="mt-2 grid gap-2">
                    {d.status === 'assigned' && <Button className="min-h-12 text-base" onClick={() => update(d.id, 'picked_up', 'Pedido retirado: boa entrega!')}><PackageCheck className="size-5" aria-hidden />Peguei o pedido</Button>}
                    {d.status === 'picked_up' && <Button className="min-h-12 text-base" onClick={() => update(d.id, 'delivered', 'Entrega concluída')}><PackageCheck className="size-5" aria-hidden />Entregue</Button>}
                    <Button variant="ghost" className="min-h-11 text-danger-700" onClick={() => notDelivered(d)}>Não entregue</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      {done.length > 0 && (
        <section className="mt-8" aria-labelledby="recentes">
          <h2 id="recentes" className="mb-2 text-sm font-semibold text-stone-700">Recentes</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-white text-sm">
            {done.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-3">
                <span className="flex items-center gap-2"><span className="font-semibold tabular">#{d.order.number}</span>
                  <Badge tone={DELIVERY_STATUS[d.status]?.tone}>{DELIVERY_STATUS[d.status]?.label ?? 'Encerrada'}</Badge></span>
                <span className="text-stone-500 tabular">{dateTime(d.delivered_at ?? d.assigned_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
