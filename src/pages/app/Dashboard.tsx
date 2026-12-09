import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Badge, Card, PageHeader, Spinner, Stat } from '@/components/ui'
import { LimitMeter } from '@/components/gates'
import { NAV } from '@/components/AppShell'
import { currentStep, TOTAL_STEPS, type Onboarding } from '@/lib/wizard'

interface Summary { today_orders: number; today_sales: number; today_received: number; pending_orders: number; in_progress: number
  is_open: boolean; last_7_days: { day: string; orders: number; sales: number }[] }

export default function Dashboard() {
  const t = useTenant()
  const canDash = t.hasPermission('dashboard.view')
  const { data, loading } = useData<Summary>(
    () => canDash ? supabase.rpc('dashboard_summary', { p_tenant: t.tenant.tenant_id }) : Promise.resolve({ data: null, error: null }),
    [t.tenant.tenant_id, canDash])

  if (!canDash) {
    // perfis operacionais (cozinha/entregador) vão direto para sua área
    const first = NAV.find((i) => i.to && t.hasPermission(i.perm))
    return (
      <div>
        <PageHeader title={`Olá!`} subtitle={`Você está em ${t.tenant.name} como ${t.tenant.role_name}.`} />
        {first && <Link className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-sm text-white" to={`/app/${t.tenant.slug}/${first.to}`}>Ir para {first.label}</Link>}
      </div>
    )
  }
  if (loading || !data) return <Spinner />
  const max = Math.max(1, ...data.last_7_days.map((d) => Number(d.sales)))
  return (
    <div className="space-y-5">
      <PageHeader title="Início" subtitle={<span className="inline-flex items-center gap-2">Loja {data.is_open ? <Badge tone="green">aberta</Badge> : <Badge tone="red">fechada</Badge>}</span>} />
      <PreparingBanner />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pedidos hoje" value={data.today_orders} />
        <Stat label="Vendas hoje" value={money(data.today_sales)} hint="Pedidos não cancelados" />
        <Stat label="Recebido hoje" value={money(data.today_received)} hint="Pagamentos confirmados" />
        <Stat label="Aguardando confirmação" value={data.pending_orders} hint={`${data.in_progress} em andamento`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Vendas nos últimos 7 dias" className="lg:col-span-2">
          <div className="flex h-40 items-end gap-2" role="img" aria-label="Gráfico de vendas dos últimos 7 dias">
            {data.last_7_days.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                <div className="w-full rounded-t bg-brand-500" style={{ height: `${(Number(d.sales) / max) * 100}%`, minHeight: 2 }} title={`${money(d.sales)} · ${d.orders} pedidos`} />
                <span className="text-[10px] text-stone-500">{new Date(d.day + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short' })}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Uso do plano">
          <div className="space-y-3">
            {['max_products', 'max_categories', 'max_employees', 'max_couriers'].map((k) => <LimitMeter key={k} limitKey={k} />)}
          </div>
          {t.hasPermission('subscription.view') && <Link to={`/app/${t.tenant.slug}/assinatura`} className="mt-4 inline-block text-sm underline">Ver plano</Link>}
        </Card>
      </div>
    </div>
  )
}

/** Loja em preparação (criada pelo assistente e ainda não publicada): convite para continuar. */
function PreparingBanner() {
  const t = useTenant()
  const canView = t.hasPermission('settings.view')
  const { data } = useData<{ published: boolean; missing: string[]; onboarding: Onboarding }>(
    () => canView ? supabase.rpc('storefront_readiness', { p_tenant: t.tenant.tenant_id }) : Promise.resolve({ data: null, error: null }),
    [t.tenant.tenant_id, canView])
  if (!data || data.published) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <div>
        <p className="font-semibold text-amber-950">Sua loja está em preparação</p>
        <p className="text-sm text-amber-900">Os clientes ainda não veem o cardápio. Você parou na etapa {currentStep(data.onboarding)} de {TOTAL_STEPS}.</p>
      </div>
      {t.hasPermission('settings.edit')
        ? <Link to={`/app/${t.tenant.slug}/configurar`} className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white">Continuar configuração</Link>
        : <p className="text-sm text-amber-900">Peça ao proprietário para concluir e publicar.</p>}
    </div>
  )
}
