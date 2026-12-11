import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { money, SUB_STATUS } from '@/lib/format'
import { BarChart3, Sparkles } from 'lucide-react'
import { Alert, Button, Card, Empty, LoadError, PageHeader, PageSkeleton, Skeleton, Stat, Table } from '@/components/ui'

interface M { mrr: number; tenants_total: number; tenants_active: number; tenants_suspended: number; subs_by_status: Record<string, number>
  subs_by_plan: { plan: string; count: number; mrr: number | null }[]; delinquent_count: number; delinquent_amount: number; trialing: number
  revenue_30d: number; revenue_by_month: { month: string; amount: number }[]; cancellations_30d: number; new_tenants_30d: number }

interface Ai { enabled: boolean; model: string; cap_usd: number; warn_ratio: number; spent_usd: number; reserved_usd: number; calls: number
  warned_at: string | null; blocked: boolean; usd_per_m_input: number; usd_per_m_output: number; tenant_daily_limit: number; tenant_monthly_usd: number
  max_pages: number; history: { month: string; spent_usd: number; calls: number }[]; top_tenants: { slug: string; spent_usd: number; calls: number }[] }
const usd = (v: number) => `US$ ${Number(v).toFixed(2)}`

/** Gasto mensal da leitura de cardápios por IA: aviso em 80%, bloqueio automático ao chegar no teto. */
function AiUsage() {
  const { data, loading, error, reload } = useData<Ai>(() => supabase.rpc('platform_ai_usage'), [])
  if (loading) return <Card title="IA — leitura de cardápios (mês atual)"><div role="status" className="space-y-2"><span className="sr-only">Carregando uso da IA…</span><Skeleton className="h-6 w-40" /><Skeleton className="h-2 w-full" /></div></Card>
  if (error || !data) return (
    <Card title="IA — leitura de cardápios (mês atual)">
      <Alert tone="warning" title="Não foi possível carregar o uso da IA" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>{error ?? 'Sem resposta do servidor.'}</Alert>
    </Card>)
  const pct = Math.min(100, (Number(data.spent_usd) / Math.max(Number(data.cap_usd), 0.01)) * 100)
  const warn = pct >= Number(data.warn_ratio) * 100
  return (
    <Card title="IA — leitura de cardápios (mês atual)">
      {data.blocked ? <Alert tone="danger" className="mb-3" title="Teto mensal atingido">Novas leituras por IA estão bloqueadas até o próximo mês. As lojas são orientadas a usar planilha ou cadastro manual.</Alert>
        : warn ? <Alert tone="warning" className="mb-3" title={`${Math.round(pct)}% do teto mensal já foi usado`}>Ao chegar a 100%, novas leituras são bloqueadas automaticamente.</Alert> : null}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="tabular text-lg font-semibold text-ink">{usd(data.spent_usd)}</span><span className="text-stone-500">de {usd(data.cap_usd)} · {data.calls} leitura(s)</span></div>
      <div className="mt-2 h-2 rounded-full bg-stone-100" role="progressbar" aria-label="Uso do teto mensal de IA" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className={`h-2 rounded-full ${data.blocked ? 'bg-danger-600' : warn ? 'bg-warning-600' : 'bg-success-600'}`} style={{ width: `${pct}%` }} /></div>
      <p className="mt-2 text-xs text-stone-500">{data.enabled ? 'Ativa' : 'Desativada'} · {data.model} · {usd(data.usd_per_m_input)}/1M tokens de entrada, {usd(data.usd_per_m_output)}/1M de saída
        · por loja: {data.tenant_daily_limit} leituras/dia, até {usd(data.tenant_monthly_usd)}/mês, {data.max_pages} páginas por arquivo
        {Number(data.reserved_usd) > 0 && ` · ${usd(data.reserved_usd)} reservado em leituras em andamento`}</p>
      {data.top_tenants?.length > 0 ? <ul className="mt-3 divide-y divide-stone-100 text-sm">{data.top_tenants.map((t) => <li key={t.slug} className="flex justify-between gap-3 py-1.5"><span className="truncate">{t.slug}</span><span className="tabular shrink-0">{usd(t.spent_usd)} · {t.calls}</span></li>)}</ul>
        : <p className="mt-3 flex items-center gap-2 text-sm text-stone-500"><Sparkles aria-hidden className="size-4" />Nenhuma leitura por IA neste mês.</p>}
    </Card>
  )
}

export default function MasterDashboard() {
  const { data, loading, error, reload } = useData<M>(() => supabase.rpc('admin_metrics'), [])
  const header = <PageHeader title="Indicadores da plataforma" subtitle="Estabelecimentos de teste não entram nos números." />
  if (loading) return <PageSkeleton label="Carregando indicadores…" stats={4} rows={2} />
  if (error || !data) return <div className="space-y-5">{header}<LoadError title="Não foi possível carregar os indicadores" message={error} onRetry={reload} /></div>
  const months = data.revenue_by_month ?? []
  const plans = data.subs_by_plan ?? []
  const statuses = Object.entries(data.subs_by_status ?? {})
  const max = Math.max(1, ...months.map((r) => Number(r.amount)))
  return (
    <div className="space-y-5">
      {header}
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
          {plans.length ? <Table head={['Plano', 'Assinaturas', 'MRR']}>{plans.map((p) => <tr key={p.plan}><td className="px-3 py-2">{p.plan}</td><td className="tabular px-3 py-2">{p.count}</td><td className="tabular px-3 py-2">{money(p.mrr ?? 0)}</td></tr>)}</Table>
            : <p className="text-sm text-stone-500">Nenhuma assinatura ativa ainda.</p>}
        </Card>
        <Card title="Assinaturas por status">
          {statuses.length ? <ul className="divide-y divide-stone-100 text-sm">{statuses.map(([k, v]) => <li key={k} className="flex justify-between py-1.5"><span>{SUB_STATUS[k]?.label ?? k}</span><span className="tabular font-semibold text-ink">{v}</span></li>)}</ul>
            : <p className="text-sm text-stone-500">Nenhuma assinatura registrada.</p>}
        </Card>
      </div>
      <AiUsage />
      <Card title="Receita por mês">
        {months.length ? (
          <div role="img" aria-label={`Receita por mês: ${months.map((r) => `${r.month} ${money(r.amount)}`).join('; ')}`} className="flex h-44 items-stretch gap-2">
            {months.map((r) => (
              <div key={r.month} className="flex h-full min-w-0 flex-1 flex-col items-center gap-1">
                <div className="flex w-full flex-1 items-end"><div className="w-full rounded-t bg-brand-600" style={{ height: `${Math.max(2, (Number(r.amount) / max) * 100)}%` }} title={money(r.amount)} /></div>
                <span className="truncate text-[11px] text-stone-500">{r.month}</span>
              </div>))}
          </div>
        ) : <Empty icon={BarChart3} title="Sem receita registrada">Os pagamentos aprovados aparecem aqui, mês a mês.</Empty>}
      </Card>
    </div>
  )
}
