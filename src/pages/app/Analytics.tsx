import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Card, LoadError, PageHeader, PageSkeleton, Stat, Table } from '@/components/ui'
import { FeatureGate } from '@/components/gates'

interface A { customers_total: number; repeat_rate: number; avg_orders_per_customer: number; ltv: number
  heatmap: { dow: number; hour: number; orders: number }[]; cohorts: { cohort: string; customers: number; returned: number }[] }
const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

export default function Analytics() {
  return <FeatureGate feature="advanced_analytics" permission="analytics.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const { data, loading, error, reload } = useData<A>(() => supabase.rpc('analytics_overview', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  if (error && !data) return <LoadError message={error} onRetry={reload} />
  if (loading || !data) return <PageSkeleton label="Carregando análises…" stats={4} />
  const max = Math.max(1, ...data.heatmap.map((h) => h.orders))
  const hours = Array.from({ length: 24 }, (_, i) => i)
  return (
    <div className="space-y-5">
      <PageHeader title="Análises avançadas" subtitle="Últimos 90 dias" />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Clientes" value={data.customers_total} />
        <Stat label="Taxa de recompra" value={`${data.repeat_rate}%`} />
        <Stat label="Pedidos por cliente" value={data.avg_orders_per_customer} />
        <Stat label="Valor médio por cliente (LTV)" value={money(data.ltv)} />
      </div>
      <Card title="Horários de pico (pedidos por dia e hora)">
        <div className="overflow-x-auto"><table className="text-[10px]"><thead><tr><th />{hours.map((h) => <th key={h} className="w-6 font-normal text-stone-500">{h}</th>)}</tr></thead>
          <tbody>{DOW.map((d, di) => <tr key={d}><th className="pr-2 text-right font-normal text-stone-500">{d}</th>{hours.map((h) => {
            const v = data.heatmap.find((x) => x.dow === di && x.hour === h)?.orders ?? 0
            return <td key={h} title={`${d} ${h}h: ${v}`} className="size-6 rounded" style={{ background: v ? `rgba(234,88,12,${0.15 + 0.85 * v / max})` : '#f5f5f4' }} />
          })}</tr>)}</tbody></table></div>
      </Card>
      <Card title="Coortes de clientes (mês do 1º pedido)">
        <Table head={['Coorte', 'Clientes', 'Voltaram', '%']}>{data.cohorts.map((c) => <tr key={c.cohort}><td className="px-3 py-2">{c.cohort}</td>
          <td className="tabular px-3 py-2">{c.customers}</td><td className="tabular px-3 py-2">{c.returned}</td><td className="tabular px-3 py-2">{c.customers ? Math.round(100 * c.returned / c.customers) : 0}%</td></tr>)}</Table>
      </Card>
    </div>
  )
}
