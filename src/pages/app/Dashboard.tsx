import { ClipboardCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Alert, Badge, ButtonLink, Card, LoadError, PageHeader, PageSkeleton, Stat } from '@/components/ui'
import { usePayablesReminders } from '@/lib/payablesReminders'
import { reminderText, reminderTone } from '@/lib/payables'
import { LimitMeter } from '@/components/gates'
import { NAV } from '@/components/AppShell'
import { PreparingBanner } from '@/components/PreparingBanner'
import { AlertList } from '@/components/Radar'
import { useRadar } from '@/lib/useRadar'
import { Radar as RadarIcon } from 'lucide-react'

interface Summary { today_orders: number; today_sales: number; today_received: number; pending_orders: number; in_progress: number
  is_open: boolean; last_7_days: { day: string; orders: number; sales: number }[] }

export default function Dashboard() {
  const t = useTenant()
  const canDash = t.hasPermission('dashboard.view')
  const { data, loading, error, reload } = useData<Summary>(
    () => canDash ? supabase.rpc('dashboard_summary', { p_tenant: t.tenant.tenant_id }) : Promise.resolve({ data: null, error: null }),
    [t.tenant.tenant_id, canDash])

  if (!canDash) {
    // perfis operacionais (cozinha/entregador) vão direto para sua área
    const first = NAV.find((i) => i.to && t.hasPermission(i.perm))
    return (
      <div>
        <PageHeader title={`Olá!`} subtitle={`Você está em ${t.tenant.name} como ${t.tenant.role_name}.`} />
        {first && <ButtonLink to={`/app/${t.tenant.slug}/${first.to}`}>Ir para {first.label}</ButtonLink>}
      </div>
    )
  }
  if (error && !data) return <LoadError message={error} onRetry={reload} />
  if (loading || !data) return <PageSkeleton label="Carregando o início…" stats={4} rows={2} />
  const max = Math.max(1, ...data.last_7_days.map((d) => Number(d.sales)))
  return (
    <div className="space-y-5">
      <PageHeader title="Início" subtitle={<span className="inline-flex items-center gap-2">Loja {data.is_open ? <Badge tone="green">aberta</Badge> : <Badge tone="red">fechada</Badge>}</span>}
        actions={t.can('orders.view') && <ButtonLink variant="secondary" to={`/app/${t.tenant.slug}/resumo`}><ClipboardCheck className="size-4" aria-hidden />Resumo do dia e fechamento</ButtonLink>} />
      <PreparingBanner />
      <PayablesBanner />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pedidos hoje" value={data.today_orders} />
        <Stat label="Vendas hoje" value={money(data.today_sales)} hint="Pedidos não cancelados" />
        <Stat label="Recebido hoje" value={money(data.today_received)} hint="Pagamentos confirmados" />
        <Stat label="Aguardando confirmação" value={data.pending_orders} hint={`${data.in_progress} em andamento`} />
      </div>
      <RadarCard />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Vendas nos últimos 7 dias" className="lg:col-span-2">
          {data.last_7_days.every((d) => Number(d.sales) === 0) && <p className="mb-2 text-sm text-stone-500">Ainda não há vendas nesse período. Assim que os pedidos chegarem, o gráfico se preenche sozinho.</p>}
          <div className="flex h-40 items-end gap-2" role="img" aria-label="Gráfico de vendas dos últimos 7 dias">
            {data.last_7_days.map((d) => (
              <div key={d.day} className="flex h-full flex-1 flex-col items-center gap-1">
                {/* a coluna tem altura definida: só assim a barra em % cresce (antes ficava sempre com 2 px) */}
                <div className="flex w-full flex-1 items-end">
                  <div className="w-full rounded-t bg-brand-500" style={{ height: `${(Number(d.sales) / max) * 100}%`, minHeight: 2 }} title={`${money(d.sales)} · ${d.orders} pedidos`} />
                </div>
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

/** Lembrete do Contas a pagar no Início: atrasadas, de hoje e as que vencem nos próximos dias (inclusive pagamentos da equipe). */
function PayablesBanner() {
  const t = useTenant()
  const { reminders: r } = usePayablesReminders()
  const text = reminderText(r)
  if (!r || !text) return null
  const total = Number(r.today_amount) + Number(r.overdue_amount) + Number(r.soon_amount ?? 0)
  const team = r.payroll_today + r.payroll_overdue + (r.payroll_soon ?? 0)
  return (
    <Alert tone={reminderTone(r)} title="Contas a pagar"
      action={<ButtonLink variant="secondary" to={`/app/${t.tenant.slug}/contas-a-pagar`}>Ver contas a pagar</ButtonLink>}>
      {text}, somando {money(total)}.{team > 0 && ` Inclui ${team} ${team === 1 ? 'pagamento' : 'pagamentos'} da equipe.`}
    </Alert>
  )
}

/** ORDENA Radar no Início: só os alertas (os números do dia já estão nos cartões acima); detalhes no ORDENA Insight. */
function RadarCard() {
  const t = useTenant()
  const r = useRadar({ day: false })
  if (!r.canOrders && !r.canProducts) return null
  const base = `/app/${t.tenant.slug}`
  return (
    <Card title={<span className="inline-flex items-center gap-2"><RadarIcon className="size-4 text-brand-600" aria-hidden />ORDENA Radar</span>}
      actions={<Link to={`${base}/insight`} className="text-sm underline">Abrir o ORDENA Insight</Link>}>
      {r.loading && !r.stamp ? <p className="text-sm text-stone-500">Conferindo pedidos e cardápio…</p>
        : r.error && !r.stamp ? <p className="text-sm text-stone-600">Não foi possível carregar o Radar agora. <button type="button" className="underline" onClick={() => void r.reload()}>Tentar de novo</button></p>
        : <AlertList alerts={r.alerts} base={base} limit={3} />}
    </Card>
  )
}

