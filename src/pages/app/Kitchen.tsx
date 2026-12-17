import { useEffect, useState } from 'react'
import { Bike, ChefHat, Clock, MessageSquareWarning, ShoppingBag, Utensils } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { FULFILLMENT, ORDER_STATUS } from '@/lib/format'
import { orderAge, type Urgency } from '@/lib/orderQueue'
import { Badge, Button, cn, Empty, PageHeader, SkeletonList } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { signalBridge } from '@/lib/n8nBridge'

interface KOrder { id: string; number: number; status: string; fulfillment: string; notes: string | null; created_at: string
  customer_first_name: string; table_label?: string | null; items: { name: string; quantity: number; addons: { name: string }[]; notes: string | null }[] }

// mesma leitura da fila de Pedidos: ícone + nome da modalidade (pedido de mesa/balcão = "No local", nunca "retirada")
const FULFILLMENT_ICON: Record<string, typeof Bike> = { delivery: Bike, pickup: ShoppingBag, dine_in: Utensils }
const URGENCY_CARD: Record<Urgency, string> = { normal: 'border-l-stone-200', attention: 'border-l-amber-400', late: 'border-l-red-500' }
const URGENCY_TEXT: Record<Urgency, string> = { normal: 'text-stone-500', attention: 'text-warning-700', late: 'font-semibold text-danger-700' }
const SECTIONS = [
  { status: 'confirmed', title: 'A preparar' },
  { status: 'preparing', title: 'Em preparo' },
  { status: 'ready', title: 'Prontos' },
] as const

export default function Kitchen() {
  return <FeatureGate feature="order_management" permission="kitchen.view"><KitchenInner /></FeatureGate>
}

function KitchenInner() {
  const t = useTenant()
  const run = useAction()
  const { data, loading, error, reload } = useData<KOrder[]>(() => supabase.rpc('kitchen_queue', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  // relógio local: o tempo de espera anda sozinho, sem depender de chegar pedido novo nem de consultar o servidor
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(i) }, [])

  // A cozinha não lê a tabela de pedidos (dados pessoais); escuta o histórico de status, sem PII.
  useEffect(() => {
    const ch = supabase.channel(`kitchen-${t.tenant.tenant_id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_status_history', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => reload())
      .subscribe()
    const poll = setInterval(reload, 30000)
    return () => { supabase.removeChannel(ch); clearInterval(poll) }
  }, [t.tenant.tenant_id, reload])

  const canUpdate = t.hasPermission('kitchen.update') || t.hasPermission('orders.edit')
  const move = async (o: KOrder, status: 'preparing' | 'ready') => {
    const ok = await run(() => supabase.rpc('update_order_status', { p_order: o.id, p_status: status }))
    if (ok !== undefined) signalBridge({ type: 'order.status_changed', order_id: o.id }, t.tenant)
    reload()
  }
  const orders = data ?? []

  return (
    <div>
      <PageHeader title="Cozinha" subtitle="Fila de produção. O tempo de espera e a fila se atualizam sozinhos." />
      {loading && !data ? <SkeletonList rows={3} label="Carregando a fila da cozinha…" />
        : error && !data ? <Empty title="Não foi possível carregar a fila" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
        : !orders.length ? <Empty icon={ChefHat} title="Nenhum pedido na fila">Os pedidos confirmados aparecem aqui automaticamente, do mais antigo para o mais novo.</Empty>
        : (
          <div className="space-y-6">
            {SECTIONS.map((s) => {
              const list = orders.filter((o) => o.status === s.status)
              if (!list.length) return null
              return (
                <section key={s.status} aria-labelledby={`k-${s.status}`}>
                  <h2 id={`k-${s.status}`} className="mb-2 flex items-center gap-2 text-sm font-semibold text-stone-700">
                    {s.title}<span className="rounded-full bg-stone-200 px-2 text-xs tabular">{list.length}</span></h2>
                  <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {list.map((o) => {
                      const age = orderAge(o.created_at, now, o.status)
                      const FIcon = FULFILLMENT_ICON[o.fulfillment] ?? ShoppingBag
                      return (
                        <li key={o.id} aria-label={`Pedido #${o.number}`}
                          className={cn('flex flex-col rounded-card border border-l-4 border-line bg-white p-4', URGENCY_CARD[age.urgency])}>
                          <header className="flex items-center justify-between gap-2">
                            <span className="text-xl font-bold tabular">#{o.number}</span>
                            <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge>
                          </header>
                          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                            <span className="flex items-center gap-1 font-medium text-stone-700"><FIcon className="size-4" aria-hidden />{FULFILLMENT[o.fulfillment] ?? o.fulfillment}</span>
                            <span className={cn('flex items-center gap-1', URGENCY_TEXT[age.urgency])}><Clock className="size-4" aria-hidden />
                              <span data-testid="espera">{age.label}{age.urgency === 'late' ? ' · atrasado' : ''}</span></span>
                            {o.table_label ? <span className="font-semibold text-ink">{o.table_label}</span> : <span className="text-stone-500">{o.customer_first_name}</span>}
                          </p>
                          <ul className="mt-3 space-y-1.5">
                            {o.items.map((i, k) => (
                              <li key={k} className="text-base"><span className="font-semibold tabular">{i.quantity}x</span> {i.name}
                                {i.addons?.length > 0 && <span className="block pl-6 text-sm text-stone-600">+ {i.addons.map((a) => a.name).join(', ')}</span>}
                                {i.notes && <span className="block pl-6 text-sm font-medium text-warning-800">Obs.: {i.notes}</span>}</li>
                            ))}
                          </ul>
                          {o.notes && <p className="mt-3 flex gap-2 rounded-control bg-warning-50 p-2 text-sm text-warning-800"><MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />{o.notes}</p>}
                          {canUpdate && o.status !== 'ready' && (
                            <div className="mt-auto flex gap-2 pt-4">
                              {o.status === 'confirmed' && <Button className="min-h-11 flex-1" onClick={() => move(o, 'preparing')}>Iniciar preparo</Button>}
                              <Button variant={o.status === 'confirmed' ? 'secondary' : 'primary'} className="min-h-11 flex-1" onClick={() => move(o, 'ready')}>Pronto</Button>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        )}
    </div>
  )
}
