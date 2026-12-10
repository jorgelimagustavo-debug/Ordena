import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { date, money } from '@/lib/format'
import { Badge, cn, LoadError, PageHeader, PageSkeleton, Table } from '@/components/ui'
import { FeatureGate } from '@/components/gates'
import { CustomerDetailModal } from './Customers'
import { whatsappUrl } from '@/lib/whatsapp'

const SEG: Record<string, { label: string; tone: string; hint: string }> = {
  vip: { label: 'VIP', tone: 'orange', hint: '10% que mais compram' },
  recurrent: { label: 'Recorrentes', tone: 'green', hint: '3+ pedidos, ativos' },
  new: { label: 'Novos', tone: 'blue', hint: '1º pedido recente' },
  at_risk: { label: 'Em risco', tone: 'amber', hint: 'sem pedir há 30–60 dias' },
  inactive: { label: 'Inativos', tone: 'red', hint: 'sem pedir há 60+ dias' },
  never_ordered: { label: 'Sem pedidos', tone: 'stone', hint: 'cadastrados manualmente' },
}
interface Seg { counts: Record<string, number>; customers: { id: string; name: string; phone: string; orders_count: number; total_spent: number; avg_ticket: number
  last_order_at: string | null; segment: string; marketing_consent: boolean }[] }

export default function Crm() {
  return <FeatureGate feature="crm" permission="crm.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const { data, loading, error, reload } = useData<Seg>(() => supabase.rpc('crm_segments', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  const [seg, setSeg] = useState<string | null>(null)
  const [detail, setDetail] = useState<string | null>(null)
  if (error && !data) return <LoadError message={error} onRetry={reload} />
  if (loading || !data) return <PageSkeleton label="Carregando segmentos de clientes…" stats={4} />
  const rows = data.customers.filter((c) => !seg || c.segment === seg)
  return (
    <div>
      <PageHeader title="CRM" subtitle="Segmentação automática pelo histórico de compras" />
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Object.entries(SEG).map(([k, s]) => (
          <button key={k} onClick={() => setSeg(seg === k ? null : k)} aria-pressed={seg === k}
            className={cn('rounded-card border bg-white p-3 text-left', seg === k ? 'border-stone-900 ring-1 ring-stone-900' : 'border-line')}>
            <p className="text-xs text-stone-500">{s.label}</p><p className="tabular text-2xl font-semibold">{data.counts[k] ?? 0}</p><p className="text-[11px] text-stone-500">{s.hint}</p>
          </button>
        ))}
      </div>
      <div className="mt-5">
        <Table head={['Cliente', 'Segmento', 'Pedidos', 'Ticket médio', 'Total', 'Último', 'Contato']}>
          {rows.map((c) => <tr key={c.id}><td className="px-3 py-2"><button className="font-medium hover:underline" onClick={() => setDetail(c.id)}>{c.name}</button></td>
            <td className="px-3 py-2"><Badge tone={SEG[c.segment].tone}>{SEG[c.segment].label}</Badge></td><td className="tabular px-3 py-2">{c.orders_count}</td>
            <td className="tabular px-3 py-2">{money(c.avg_ticket)}</td><td className="tabular px-3 py-2">{money(c.total_spent)}</td><td className="px-3 py-2">{date(c.last_order_at)}</td>
            <td className="px-3 py-2">{c.marketing_consent ? <a className="text-sm underline" target="_blank" rel="noreferrer" href={whatsappUrl(c.phone, `Olá, ${c.name.split(' ')[0]}! `)}>WhatsApp</a> : <span className="text-xs text-stone-400">sem consentimento</span>}</td></tr>)}
        </Table>
      </div>
      {detail && <CustomerDetailModal id={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}
