import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { money, SUB_STATUS } from '@/lib/format'
import { Card, PageHeader, Spinner, Stat, Table } from '@/components/ui'

interface M { mrr: number; tenants_total: number; tenants_active: number; tenants_suspended: number; subs_by_status: Record<string, number>
  subs_by_plan: { plan: string; count: number; mrr: number | null }[]; delinquent_count: number; delinquent_amount: number; trialing: number
  revenue_30d: number; revenue_by_month: { month: string; amount: number }[]; cancellations_30d: number; new_tenants_30d: number }

export default function MasterDashboard() {
  const { data, loading, error } = useData<M>(() => supabase.rpc('admin_metrics'), [])
  if (loading) return <Spinner />
  if (error || !data) return <p className="text-sm text-red-600">{error}</p>
  const max = Math.max(1, ...data.revenue_by_month.map((r) => Number(r.amount)))
  return (
    <div className="space-y-5">
      <PageHeader title="Indicadores da plataforma" subtitle="Estabelecimentos de teste não entram nos números." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="MRR" value={money(data.mrr)} hint={`ARR ${money(data.mrr * 12)}`} />
        <Stat label="Receita 30 dias" value={money(data.revenue_30d)} hint="Pagamentos aprovados" />
        <Stat label="Inadimplência" value={data.delinquent_count} hint={money(data.delinquent_amount)} />
        <Stat label="Cancelamentos 30 dias" value={data.cancellations_30d} />
        <Stat label="Estabelecimentos" value={data.tenants_total} hint={`${data.tenants_active} ativos · ${data.tenants_suspended} suspensos`} />
        <Stat label="Em teste grátis" value={data.trialing} />
        <Stat label="Novos 30 dias" value={data.new_tenants_30d} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Assinaturas por plano">
          <Table head={['Plano', 'Assinaturas', 'MRR']}>{data.subs_by_plan.map((p) => <tr key={p.plan}><td className="px-3 py-2">{p.plan}</td><td className="tabular px-3 py-2">{p.count}</td><td className="tabular px-3 py-2">{money(p.mrr ?? 0)}</td></tr>)}</Table>
        </Card>
        <Card title="Assinaturas por status">
          <ul className="space-y-1 text-sm">{Object.entries(data.subs_by_status).map(([k, v]) => <li key={k} className="flex justify-between"><span>{SUB_STATUS[k]?.label ?? k}</span><span className="tabular">{v}</span></li>)}</ul>
        </Card>
      </div>
      <Card title="Receita por mês">
        <div className="flex h-40 items-end gap-2">{data.revenue_by_month.map((r) => <div key={r.month} className="flex flex-1 flex-col items-center gap-1">
          <div className="w-full rounded-t bg-brand-500" style={{ height: `${(Number(r.amount) / max) * 100}%` }} title={money(r.amount)} /><span className="text-[10px] text-stone-500">{r.month}</span></div>)}
          {!data.revenue_by_month.length && <p className="text-sm text-stone-500">Sem receita registrada.</p>}</div>
      </Card>
    </div>
  )
}
