import { useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { ORDER_STATUS } from '@/lib/format'
import { Badge, Button, Empty, PageHeader, Spinner } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface KOrder { id: string; number: number; status: string; fulfillment: string; notes: string | null; created_at: string
  customer_first_name: string; items: { name: string; quantity: number; addons: { name: string }[]; notes: string | null }[] }

export default function Kitchen() {
  return <FeatureGate feature="order_management" permission="kitchen.view"><KitchenInner /></FeatureGate>
}

function KitchenInner() {
  const t = useTenant()
  const run = useAction()
  const { data, loading, reload } = useData<KOrder[]>(() => supabase.rpc('kitchen_queue', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])

  // A cozinha não lê a tabela de pedidos (dados pessoais); escuta o histórico de status, sem PII.
  useEffect(() => {
    const ch = supabase.channel(`kitchen-${t.tenant.tenant_id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_status_history', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => reload())
      .subscribe()
    const poll = setInterval(reload, 30000)
    return () => { supabase.removeChannel(ch); clearInterval(poll) }
  }, [t.tenant.tenant_id, reload])

  const canUpdate = t.hasPermission('kitchen.update') || t.hasPermission('orders.edit')
  const mins = (d: string) => Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60000))

  return (
    <div>
      <PageHeader title="Cozinha" subtitle="Fila de produção" />
      {loading ? <Spinner /> : !data?.length ? <Empty title="Nenhum pedido na fila" /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((o) => (
            <article key={o.id} className="rounded-xl border border-stone-200 bg-white p-4">
              <header className="flex items-center justify-between">
                <span className="text-lg font-bold">#{o.number}</span>
                <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
              </header>
              <p className="text-xs text-stone-500">{o.customer_first_name} · há {mins(o.created_at)} min · {o.fulfillment === 'delivery' ? 'entrega' : 'retirada'}</p>
              <ul className="mt-3 space-y-1.5">
                {o.items.map((i, k) => (
                  <li key={k} className="text-sm"><span className="font-semibold">{i.quantity}x</span> {i.name}
                    {i.addons?.length > 0 && <span className="block pl-5 text-xs text-stone-600">+ {i.addons.map((a) => a.name).join(', ')}</span>}
                    {i.notes && <span className="block pl-5 text-xs font-medium text-amber-700">⚠ {i.notes}</span>}</li>
                ))}
              </ul>
              {o.notes && <p className="mt-2 rounded bg-amber-50 p-2 text-xs">{o.notes}</p>}
              {canUpdate && (
                <div className="mt-3 flex gap-2">
                  {o.status === 'confirmed' && <Button className="flex-1" onClick={async () => { await run(() => supabase.rpc('update_order_status', { p_order: o.id, p_status: 'preparing' })); reload() }}>Iniciar preparo</Button>}
                  {o.status !== 'ready' && <Button variant={o.status === 'confirmed' ? 'secondary' : 'primary'} className="flex-1" onClick={async () => { await run(() => supabase.rpc('update_order_status', { p_order: o.id, p_status: 'ready' })); reload() }}>Pronto</Button>}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
