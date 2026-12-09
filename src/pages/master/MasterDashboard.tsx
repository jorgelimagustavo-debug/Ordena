import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { money, SUB_STATUS } from '@/lib/format'
import { Card, PageHeader, Spinner, Stat, Table } from '@/components/ui'

interface M { mrr: number; tenants_total: number; tenants_active: number; tenants_suspended: number; subs_by_status: Record<string, number>
  subs_by_plan: { plan: string; count: number; mrr: number | null }[]; delinquent_count: number; delinquent_amount: number; trialing: number
  revenue_30d: number; revenue_by_month: { month: string; amount: number }[]; cancellations_30d: number; new_tenants_30d: number }

interface Ai { enabled: boolean; model: string; cap_usd: number; warn_ratio: number; spent_usd: number; reserved_usd: number; calls: number
  warned_at: string | null; blocked: boolean; usd_per_m_input: number; usd_per_m_output: number; tenant_daily_limit: number; tenant_monthly_usd: number
  max_pages: number; history: { month: string; spent_usd: number; calls: number }[]; top_tenants: { slug: string; spent_usd: number; calls: number }[] }
const usd = (v: number) => `US$ ${Number(v).toFixed(2)}`

/** Gasto mensal da leitura de cardápios por IA: aviso em 80%, bloqueio automático ao chegar no teto. */
function AiUsage() {
  const { data } = useData<Ai>(() => supabase.rpc('platform_ai_usage'), [])
  if (!data) return null
  const pct = Math.min(100, (Number(data.spent_usd) / Math.max(Number(data.cap_usd), 0.01)) * 100)
  const warn = pct >= Number(data.warn_ratio) * 100
  return (
    <Card title="IA — leitura de cardápios (mês atual)">
      {data.blocked ? <p role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-800">Teto mensal atingido: novas leituras por IA estão bloqueadas até o próximo mês. As lojas são orientadas a usar planilha ou cadastro manual.</p>
        : warn ? <p role="alert" className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">Aviso: {Math.round(pct)}% do teto mensal já foi usado.</p> : null}
      <div className="flex items-baseline justify-between text-sm"><span className="tabular text-lg font-semibold">{usd(data.spent_usd)}</span><span className="text-stone-500">de {usd(data.cap_usd)} · {data.calls} leitura(s)</span></div>
      <div className="mt-2 h-2 rounded-full bg-stone-100"><div className={`h-2 rounded-full ${data.blocked ? 'bg-red-500' : warn ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} /></div>
      <p className="mt-2 text-xs text-stone-500">{data.enabled ? 'Ativa' : 'Desativada'} · {data.model} · {usd(data.usd_per_m_input)}/1M tokens de entrada, {usd(data.usd_per_m_output)}/1M de saída
        · por loja: {data.tenant_daily_limit} leituras/dia, até {usd(data.tenant_monthly_usd)}/mês, {data.max_pages} páginas por arquivo
        {Number(data.reserved_usd) > 0 && ` · ${usd(data.reserved_usd)} reservado em leituras em andamento`}</p>
      {data.top_tenants.length > 0 && <ul className="mt-3 space-y-1 text-sm">{data.top_tenants.map((t) => <li key={t.slug} className="flex justify-between"><span>{t.slug}</span><span className="tabular">{usd(t.spent_usd)} · {t.calls}</span></li>)}</ul>}
    </Card>
  )
}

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
      <AiUsage />
      <Card title="Receita por mês">
        <div className="flex h-40 items-end gap-2">{data.revenue_by_month.map((r) => <div key={r.month} className="flex flex-1 flex-col items-center gap-1">
          <div className="w-full rounded-t bg-brand-500" style={{ height: `${(Number(r.amount) / max) * 100}%` }} title={money(r.amount)} /><span className="text-[10px] text-stone-500">{r.month}</span></div>)}
          {!data.revenue_by_month.length && <p className="text-sm text-stone-500">Sem receita registrada.</p>}</div>
      </Card>
    </div>
  )
}
