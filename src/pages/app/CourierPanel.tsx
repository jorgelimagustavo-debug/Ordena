import { useEffect } from 'react'
import { MapPin, Phone } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, money, PAYMENT_METHODS } from '@/lib/format'
import { Badge, Button, Empty, PageHeader, Spinner } from '@/components/ui'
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
  const { data, loading, reload } = useData<MyDelivery[]>(() => supabase.rpc('courier_my_deliveries', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  useEffect(() => {
    // RLS: o entregador só recebe eventos das próprias entregas
    const ch = supabase.channel(`courier-${t.tenant.tenant_id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => reload()).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [t.tenant.tenant_id, reload])

  const update = async (id: string, status: string) => { await run(() => supabase.rpc('courier_update_delivery', { p_delivery: id, p_status: status }), 'Entrega atualizada'); reload() }
  const open = (data ?? []).filter((d) => ['assigned', 'picked_up'].includes(d.status))
  const done = (data ?? []).filter((d) => !['assigned', 'picked_up'].includes(d.status))

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Minhas entregas" />
      {loading ? <Spinner /> : !open.length ? <Empty title="Nenhuma entrega atribuída a você" /> : (
        <ul className="space-y-3">
          {open.map((d) => {
            const a = d.order.address ?? {}
            const addr = [a.street, a.number, a.complement, a.neighborhood].filter(Boolean).join(', ')
            return (
              <li key={d.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex items-center justify-between"><span className="text-lg font-bold">#{d.order.number}</span>
                  <Badge tone={d.status === 'picked_up' ? 'sky' : 'amber'}>{d.status === 'picked_up' ? 'Em rota' : 'Retirar no balcão'}</Badge></div>
                <p className="mt-1 font-medium">{d.order.customer_name}</p>
                <a className="mt-1 flex items-center gap-1.5 text-sm underline" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer"><MapPin className="size-4" />{addr}</a>
                {a.reference && <p className="text-xs text-stone-500">Ref.: {a.reference}</p>}
                {d.order.customer_phone && <a className="mt-1 flex items-center gap-1.5 text-sm underline" href={`tel:+${d.order.customer_phone}`}><Phone className="size-4" />+{d.order.customer_phone}</a>}
                <p className="mt-2 text-sm">Cobrar: <strong className="tabular">{d.order.payment_status === 'paid' ? 'já pago' : money(d.order.total)}</strong>
                  {d.order.payment_status !== 'paid' && ` · ${PAYMENT_METHODS[d.order.payment_method] ?? d.order.payment_method}`}
                  {d.order.change_for ? ` · troco p/ ${money(d.order.change_for)}` : ''}</p>
                {d.order.notes && <p className="mt-1 rounded bg-amber-50 p-2 text-xs">{d.order.notes}</p>}
                <div className="mt-3 flex gap-2">
                  {d.status === 'assigned' && <Button className="flex-1" onClick={() => update(d.id, 'picked_up')}>Peguei o pedido</Button>}
                  {d.status === 'picked_up' && <Button className="flex-1" onClick={() => update(d.id, 'delivered')}>Entregue</Button>}
                  <Button variant="secondary" onClick={() => update(d.id, 'failed')}>Não entregue</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {done.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-stone-700">Recentes</h2>
          <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white text-sm">
            {done.map((d) => <li key={d.id} className="flex justify-between px-4 py-2"><span>#{d.order.number} · {d.status === 'delivered' ? 'entregue' : d.status}</span><span className="text-stone-500">{dateTime(d.delivered_at ?? d.assigned_at)}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  )
}
