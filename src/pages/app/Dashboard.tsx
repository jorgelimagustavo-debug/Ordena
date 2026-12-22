// Início (redesign): no celular, operação rápida; no computador, painel de gestão.
// Fontes de dados (as mesmas de antes, sem mudança no banco):
//   • dashboard_summary — números de hoje e últimos 7 dias (exige dashboard.view);
//   • report_sales — períodos de 7/30 dias com recebido e ticket médio (só com reports.view);
//   • pedidos em aberto e alertas do ORDENA Radar (useRadar; RLS por loja, orders.view/products.view);
//   • últimos pedidos (orders.view).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Banknote, ChefHat, ClipboardCheck, ClipboardList, ExternalLink, FlaskConical, Hourglass, Plus, Radar as RadarIcon, Receipt, Wallet } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Alert, ButtonLink, LoadError, PageHeader, PageSkeleton, SegmentedControl, StaleDataAlert } from '@/components/ui'
import { usePayablesReminders } from '@/lib/payablesReminders'
import { reminderText, reminderTone } from '@/lib/payables'
import { LimitMeter } from '@/components/gates'
import { NAV } from '@/components/AppShell'
import { PreparingBanner } from '@/components/PreparingBanner'
import { NexaDashboardBanner } from '@/components/NexaHighlight'
import { nexaHiddenForRole } from '@/lib/nexa'
import { AlertList } from '@/components/Radar'
import { useStorePause } from '@/components/StorePause'
import { useRadar } from '@/lib/useRadar'
import { attentionItems, avgTicket, fillDays, kitchenCounts, oldestPendingMinutes, periodRange, PERIOD_LABEL, totals, versus, type DayPoint, type Period } from '@/lib/dashboard'
import { AttentionList, EmptyToday, Metric, Panel, PendingHero, QuickActions, RecentOrders, SalesChart, StoreStatus, primaryCls, secondaryCls, shareStore,
  type RecentOrder } from '@/components/dashboard'

interface Summary { today_orders: number; today_sales: number; today_received: number; pending_orders: number; in_progress: number
  is_open: boolean; last_7_days: { day: string; orders: number; sales: number }[] }
interface SalesReport { orders: number; sales: number | string; avg_ticket: number | string; received: number | string; by_day: { day: string; orders: number; sales: number }[] }

const empty = { data: null, error: null }

export default function Dashboard() {
  const t = useTenant()
  const canDash = t.hasPermission('dashboard.view')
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
  return <Home />
}

function Home() {
  const t = useTenant()
  const { ctx } = useAuth()
  const tid = t.tenant.tenant_id
  const base = `/app/${t.tenant.slug}`
  const storeUrl = `${location.origin}/${t.tenant.slug}`
  const canOrders = t.can('orders.view')
  const canReports = t.hasPermission('reports.view')
  const [period, setPeriod] = useState<Period>('today')

  const sum = useData<Summary>(() => supabase.rpc('dashboard_summary', { p_tenant: tid }), [tid])
  // "hoje" no fuso da loja = último dia da série do servidor
  const today = sum.data?.last_7_days.at(-1)?.day?.slice(0, 10) ?? null
  const range = today && period !== 'today' && canReports ? periodRange(today, period) : null
  const rep = useData<SalesReport>(() => range ? supabase.rpc('report_sales', { p_tenant: tid, p_from: range.from, p_to: range.to }) : Promise.resolve(empty),
    [tid, range?.from, range?.to])
  // gráfico de 7 dias com o recebido: o mesmo do período "7 dias" quando há relatório
  const recent = useData<RecentOrder[]>(() => canOrders
    ? supabase.from('orders').select('id, number, status, total, fulfillment, created_at, customer_name').eq('tenant_id', tid)
      .order('created_at', { ascending: false }).limit(6)
    : Promise.resolve(empty), [tid, canOrders])
  const radar = useRadar({ day: false })
  const pause = useStorePause()

  // tempo real: pedido novo ou mudança de situação atualiza números e lista (a RLS filtra o que chega)
  const reloads = useRef({ sum: sum.reload, recent: recent.reload, rep: rep.reload })
  useEffect(() => { reloads.current = { sum: sum.reload, recent: recent.reload, rep: rep.reload } })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => { void reloads.current.sum(); void reloads.current.recent(); void reloads.current.rep() }, 900) }
    const ch = supabase.channel(`inicio-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, refresh).subscribe()
    const onFocus = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onFocus)
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onFocus) }
  }, [tid])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i) }, [])

  const d = sum.data
  const week: DayPoint[] = useMemo(() => (d ? d.last_7_days.map((x) => ({ day: String(x.day).slice(0, 10), orders: Number(x.orders), sales: Number(x.sales) })) : []), [d])
  if (sum.error && !d) return <LoadError message={sum.error} onRetry={sum.reload} />
  if (sum.loading || !d) return <PageSkeleton label="Carregando o início…" stats={4} rows={2} />

  const share = () => void shareStore(t.tenant.name, storeUrl)
  const kitchen = radar.open ? kitchenCounts(radar.open) : null
  const oldest = oldestPendingMinutes(radar.open, now)
  const yesterday = week.at(-2)
  const vsOrders = yesterday ? versus(Number(d.today_orders), yesterday.orders) : null
  const vsSales = yesterday ? versus(Number(d.today_sales), yesterday.sales) : null
  const zeroToday = Number(d.today_orders) === 0 && Number(d.pending_orders) === 0 && Number(d.in_progress) === 0
  const items = attentionItems({ pending: Number(d.pending_orders), oldestPending: oldest, preparing: kitchen?.preparing ?? 0, ready: kitchen?.ready ?? 0,
    canKitchen: t.can('kitchen.view') })
  const preparingValue = kitchen ? kitchen.preparing : Number(d.in_progress)
  const preparingLabel = kitchen ? 'Em preparo' : 'Em andamento'
  const preparingHint = kitchen ? (kitchen.ready + kitchen.out > 0 ? `${kitchen.ready} ${kitchen.ready === 1 ? 'pronto' : 'prontos'} · ${kitchen.out} em entrega` : 'na cozinha agora') : 'confirmados até a entrega'

  // números do período escolhido (computador). Sem relatório, 7 dias saem da série do Início e o recebido fica "—".
  const repOk = range && rep.data && !rep.loading
  const series: DayPoint[] = period === '30d' && repOk ? fillDays(rep.data!.by_day, range!.from, range!.to)
    : period === '7d' && repOk ? fillDays(rep.data!.by_day, range!.from, range!.to) : week
  const pm = period === 'today'
    ? { orders: Number(d.today_orders), sales: Number(d.today_sales), avg: avgTicket(d.today_sales, d.today_orders), received: Number(d.today_received) as number | null }
    : repOk ? { orders: Number(rep.data!.orders), sales: Number(rep.data!.sales), avg: Number(rep.data!.orders) ? Number(rep.data!.avg_ticket) : null, received: Number(rep.data!.received) as number | null }
    : (() => { const s = totals(week); return { orders: s.orders, sales: s.sales, avg: avgTicket(s.sales, s.orders), received: null } })()
  const periodLoading = period !== 'today' && canReports && (rep.loading || !rep.data) && !rep.error
  const suffix = period === 'today' ? 'hoje' : `· ${PERIOD_LABEL[period]}`
  const periods: Period[] = canReports ? ['today', '7d', '30d'] : ['today', '7d']

  const radarBlock = (radar.canOrders || radar.canProducts) && (
    <div className="mt-3 border-t border-stone-100 pt-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500"><RadarIcon className="size-3.5 text-brand-600" aria-hidden />ORDENA Radar</p>
        <Link to={`${base}/insight`} className="text-sm font-medium text-ink underline underline-offset-2">Abrir o ORDENA Insight</Link>
      </div>
      {radar.loading && !radar.stamp ? <p className="text-sm text-stone-500">Conferindo pedidos e cardápio…</p>
        : radar.error && !radar.stamp ? <p className="text-sm text-stone-600">Não foi possível carregar o Radar agora. <button type="button" className="underline" onClick={() => void radar.reload()}>Tentar de novo</button></p>
        : <AlertList alerts={radar.alerts} base={base} limit={3} />}
    </div>
  )
  const attention = (
    <Panel title="O que precisa de atenção agora" labelledBy="atencao-agora">
      {items.length ? <AttentionList items={items} base={base} />
        : !(radar.canOrders || radar.canProducts) && <p className="text-sm text-stone-500">Nenhum pedido esperando confirmação agora.</p>}
      {radarBlock}
    </Panel>
  )
  const plan = (
    <Panel title="Uso do plano" labelledBy="uso-plano"
      actions={t.hasPermission('subscription.view') && <Link to={`${base}/assinatura`} className="font-medium text-ink underline underline-offset-2">Ver plano</Link>}>
      <div className="space-y-3">{['max_products', 'max_categories', 'max_employees', 'max_couriers'].map((k) => <LimitMeter key={k} limitKey={k} />)}</div>
    </Panel>
  )
  const recentPanel = canOrders && (
    <Panel title="Últimos pedidos" labelledBy="ultimos-pedidos" actions={<Link to={`${base}/pedidos`} className="font-medium text-ink underline underline-offset-2">Ver todos</Link>}>
      {recent.error && !recent.data ? <p className="text-sm text-stone-600">Não foi possível carregar os pedidos. <button type="button" className="underline" onClick={() => void recent.reload()}>Tentar de novo</button></p>
        : !recent.data ? <p className="text-sm text-stone-500">Carregando…</p>
        : <RecentOrders rows={recent.data} base={base} mobileLimit={4} />}
    </Panel>
  )

  return (
    <div className="space-y-4 lg:space-y-5">
      {/* Cabeçalho: nome e situação da loja; no computador, período e atalhos */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {/* o título da página continua "Início" (contrato dos E2E); o nome da loja vem logo abaixo, em destaque */}
          <h1 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Início</h1>
          <p className="truncate text-2xl font-bold tracking-tight text-ink lg:text-[26px]">{t.tenant.name}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StoreStatus isOpen={d.is_open} paused={pause.paused} pausedLabel={pause.label} />
            <span className="hidden text-xs text-stone-500 sm:inline">Atualiza em tempo real</span>
          </div>
        </div>
        <div className="hidden flex-wrap items-center gap-2 lg:flex">
          <SegmentedControl label="Período" value={period} onChange={setPeriod} options={periods.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
          {canOrders && <Link to={`${base}/resumo`} className={secondaryCls}><ClipboardCheck className="size-4" aria-hidden />Resumo do dia e fechamento</Link>}
          <a href={`/${t.tenant.slug}`} target="_blank" rel="noreferrer" className={secondaryCls}><ExternalLink className="size-4" aria-hidden />Ver loja pública</a>
          {ctx?.platform_role && <Link to="/master" className={secondaryCls}><FlaskConical className="size-4" aria-hidden />Painel MASTER</Link>}
          {t.can('orders.create') && <Link to={`${base}/pedidos?novo=1`} className={primaryCls}><Plus className="size-4" aria-hidden />Novo pedido</Link>}
        </div>
      </header>

      {/* celular: ações rápidas logo abaixo do topo */}
      <div className="lg:hidden"><QuickActions base={base} canCreate={t.can('orders.create')} canOrders={canOrders} onShare={share} /></div>

      <PreparingBanner />
      <PayablesBanner />
      {t.hasPermission('nexa.view') && !nexaHiddenForRole(t.tenant.base_role) && <NexaDashboardBanner tenantId={t.tenant.tenant_id} base={base} />}
      {sum.error && <StaleDataAlert message={sum.error} onRetry={sum.reload} />}

      {zeroToday && period === 'today' && <EmptyToday url={storeUrl} onShare={share} />}

      {/* Um só conteúdo; a grade muda a ordem e o tamanho: celular em coluna (ação primeiro), computador em painel. */}
      <div className="grid gap-4 lg:grid-cols-3 lg:items-start lg:gap-5">
        {/* celular: destaque do que espera confirmação + 4 números de hoje */}
        <div className="space-y-4 lg:hidden">
          {!zeroToday && <PendingHero count={Number(d.pending_orders)} oldest={oldest} to={`${base}/pedidos`} canConfirm={t.can('orders.confirm')} />}
          <div className="grid grid-cols-2 gap-3">
            <Metric label="Pedidos hoje" value={d.today_orders} icon={Receipt} hint={vsOrders?.text} trend={vsOrders?.trend} />
            <Metric label="Vendas hoje" value={money(d.today_sales)} icon={Wallet} hint={vsSales?.text ?? 'Não canceladas'} trend={vsSales?.trend} />
            <Metric label="Recebido hoje" value={money(d.today_received)} icon={Banknote} hint="Pagamentos confirmados" />
            <Metric label={preparingLabel} value={preparingValue} icon={ChefHat} hint={preparingHint} />
          </div>
        </div>

        {/* computador: métricas do período em linha */}
        <div className="hidden lg:col-span-3 lg:block">
          {rep.error && period !== 'today' && <StaleDataAlert className="mb-4" title="Não foi possível carregar o período" message={rep.error} onRetry={rep.reload} />}
          <div className="grid grid-cols-5 gap-4" aria-busy={periodLoading || undefined}>
            <Metric testId="m-pedidos" label={`Pedidos ${suffix}`} value={periodLoading ? '…' : pm.orders} icon={Receipt}
              hint={period === 'today' ? vsOrders?.text ?? 'Não cancelados' : 'Não cancelados'} trend={period === 'today' ? vsOrders?.trend : undefined} />
            <Metric testId="m-vendas" label={`Vendas ${suffix}`} value={periodLoading ? '…' : money(pm.sales)} icon={Wallet}
              hint={period === 'today' ? vsSales?.text ?? 'Pedidos não cancelados' : 'Pedidos não cancelados'} trend={period === 'today' ? vsSales?.trend : undefined} />
            <Metric testId="m-ticket" label={`Ticket médio ${suffix}`} value={periodLoading ? '…' : pm.avg == null ? null : money(pm.avg)} icon={ClipboardList}
              hint={pm.avg == null && !periodLoading ? 'Sem pedidos no período' : 'Vendas ÷ pedidos'} />
            <Metric testId="m-recebido" label={`Recebido ${suffix}`} value={periodLoading ? '…' : pm.received == null ? null : money(pm.received)} icon={Banknote}
              hint={pm.received == null && !periodLoading ? 'Veja em Relatórios' : 'Pagamentos confirmados'} />
            <Metric testId="m-aguardando" label="Aguardando agora" value={d.pending_orders} icon={Hourglass} tone={Number(d.pending_orders) > 0 ? 'alert' : 'neutral'}
              hint={Number(d.pending_orders) > 0 ? (oldest != null ? `mais antigo há ${oldest} min` : 'confirme os pedidos') : `${d.in_progress} em andamento`} />
          </div>
        </div>

        <div className="min-w-0 lg:col-start-3 lg:row-span-2 lg:row-start-2">{attention}</div>

        <Panel className="lg:col-span-2 lg:col-start-1 lg:row-start-2" title={`Vendas · ${period === '30d' ? 'últimos 30 dias' : 'últimos 7 dias'}`} labelledBy="vendas-grafico"
          actions={<span className="tabular text-xs text-stone-500 sm:text-sm">Total <span className="font-semibold text-ink">{money(totals(series).sales)}</span><span className="hidden sm:inline"> · {totals(series).orders} pedidos</span></span>}>
          <SalesChart days={series} caption={`Gráfico de vendas dos ${period === '30d' ? 'últimos 30 dias' : 'últimos 7 dias'}`} />
        </Panel>

        {recentPanel && <div className="min-w-0 lg:col-span-2 lg:col-start-1 lg:row-span-2 lg:row-start-3">{recentPanel}</div>}
        {canOrders && <Link to={`${base}/resumo`} className={`${secondaryCls} w-full lg:hidden`}><ClipboardCheck className="size-4" aria-hidden />Resumo do dia e fechamento</Link>}
        <div className="min-w-0 lg:col-start-3 lg:row-start-4">{plan}</div>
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
