// Visão geral: indicadores da base (agora) + indicadores do período (crm_period, com comparação).
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { supabase } from '@/lib/supabase'
import { money } from '@/lib/format'
import { Card, LoadError, Skeleton, StaleDataAlert, Stat } from '@/components/ui'
import { isBirthdayIn, pct, periodRange, PERIODS, snapshot, variation, type PeriodPreset } from '@/lib/crm'
import { useCrm } from './context'
import { PeriodFilter } from './parts'

export interface PeriodStats { orders: number; revenue: number; buyers: number; new: number; returning: number; recovered: number; repeat_in_period: number }
export interface PeriodData { current: PeriodStats; previous: PeriodStats; evolution: { month: string; new: number; buyers: number; revenue: number }[] }

export function usePeriod(preset: PeriodPreset, custom: { from: string; to: string }) {
  const t = useTenant()
  const { tz, now } = useCrm()
  const range = periodRange(preset, tz, now, custom)
  const q = useData<PeriodData>(() => range ? supabase.rpc('crm_period', { p_tenant: t.tenant.tenant_id, p_from: range.from, p_to: range.to })
    : Promise.resolve({ data: null, error: null }), [t.tenant.tenant_id, range?.from, range?.to])
  return { ...q, range }
}

export function Delta({ cur, prev, money: isMoney }: { cur: number; prev: number; money?: boolean }) {
  const v = variation(cur, prev)
  if (v === null) return <span className="text-xs text-stone-500">sem base no período anterior</span>
  const up = v >= 0
  return <span className={up ? 'text-xs text-success-700' : 'text-xs text-danger-700'}>{up ? '▲' : '▼'} {pct(Math.abs(v))} vs. período anterior ({isMoney ? money(prev) : prev})</span>
}

export default function Overview() {
  const crm = useCrm()
  const t = useTenant()
  const [preset, setPreset] = useState<PeriodPreset>('30d')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const p = usePeriod(preset, custom)
  const s = snapshot(crm.customers, crm.total)
  const bdayToday = crm.customers.filter((c) => isBirthdayIn(c.birth_date, crm.today, 'day')).length
  const bdayMonth = crm.customers.filter((c) => isBirthdayIn(c.birth_date, crm.today, 'month')).length
  const cur = p.data?.current
  const base = `/app/${t.tenant.slug}/crm`
  return (
    <div className="space-y-5">
      <section aria-label="Base de clientes">
        <h2 className="mb-2 text-sm font-semibold text-ink">Base de clientes hoje</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="crm-overview-base">
          <Stat label="Clientes cadastrados" value={<span data-testid="crm-kpi-total">{s.total}</span>} hint={`${s.withOrders} com pedido`} />
          <Stat label="Ativos" value={<span data-testid="crm-kpi-active">{s.active}</span>} hint={`Compraram nos últimos ${crm.settings.inactive_days} dias`} />
          <Stat label="Inativos" value={<Link to={`${base}/recuperacao`} className="underline-offset-2 hover:underline" data-testid="crm-kpi-inactive">{s.inactive}</Link>} hint={`${crm.settings.inactive_days}+ dias sem comprar`} />
          <Stat label="Clientes VIP" value={<Link to={`${base}/vip`} className="underline-offset-2 hover:underline" data-testid="crm-kpi-vip">{s.vip}</Link>} hint="Em alguma categoria" />
          <Stat label="Aniversariantes" value={<Link to={`${base}/aniversariantes`} className="underline-offset-2 hover:underline" data-testid="crm-kpi-birthdays">{bdayToday}</Link>} hint={`hoje · ${bdayMonth} no mês`} />
          <Stat label="Taxa de recompra" value={<span data-testid="crm-kpi-repurchase">{pct(s.repurchaseRate)}</span>} hint="Clientes com 2+ pedidos" />
          <Stat label="Frequência de compra" value={s.avgGap === null ? '—' : `${String(s.avgGap).replace('.', ',')} dias`} hint={s.avgGap === null ? 'Precisa de clientes com 2+ pedidos' : 'Intervalo médio entre pedidos'} />
          <Stat label="Valor total comprado" value={<span data-testid="crm-kpi-value">{money(s.totalValue)}</span>} hint={s.avgPerCustomer === null ? 'Ainda sem pedidos' : `${money(s.avgPerCustomer)} por cliente`} />
        </div>
      </section>

      <section aria-label="Período">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">No período: {PERIODS[preset].toLowerCase()}</h2>
          <PeriodFilter value={preset} onChange={setPreset} custom={custom} onCustom={setCustom} />
        </div>
        {!p.range ? <p className="text-sm text-stone-600">Escolha as duas datas (até 365 dias).</p>
          : p.error && !p.data ? <LoadError message={p.error} onRetry={p.reload} />
          : !cur ? <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div> : (
          <>
            {p.error && <StaleDataAlert message={p.error} onRetry={p.reload} />}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="crm-overview-period">
              <Stat label="Clientes novos" value={<span data-testid="crm-kpi-new">{cur.new}</span>} hint={<Delta cur={cur.new} prev={p.data!.previous.new} />} />
              <Stat label="Clientes recorrentes" value={<span data-testid="crm-kpi-returning">{cur.returning}</span>} hint="Já tinham comprado antes" />
              <Stat label="Taxa de recompra no período" value={cur.buyers ? pct(cur.returning / cur.buyers) : '—'} hint={`${cur.buyers} cliente${cur.buyers === 1 ? '' : 's'} compraram`} />
              <Stat label="Ticket médio por cliente" value={cur.buyers ? money(cur.revenue / cur.buyers) : '—'} hint={cur.orders ? `${money(cur.revenue / cur.orders)} por pedido` : 'Sem pedidos no período'} />
              <Stat label="Valor comprado" value={<span data-testid="crm-kpi-revenue">{money(cur.revenue)}</span>} hint={<Delta cur={cur.revenue} prev={p.data!.previous.revenue} money />} />
              <Stat label="Pedidos de clientes" value={cur.orders} hint={cur.buyers ? `${String(Math.round((cur.orders / cur.buyers) * 10) / 10).replace('.', ',')} por cliente` : '—'} />
              <Stat label="Clientes recuperados" value={<span data-testid="crm-kpi-recovered">{cur.recovered}</span>} hint={`Voltaram após ${crm.settings.inactive_days}+ dias`} />
              <Stat label="Compraram 2+ vezes" value={cur.repeat_in_period} hint="Dentro do período" />
            </div>
          </>
        )}
      </section>

      {crm.truncated && <Card><p className="text-sm text-stone-600">A base tem {crm.total} clientes; os indicadores da base usam os 10.000 com compra mais recente.</p></Card>}
      <p className="text-xs text-stone-500">Pedidos cancelados não contam. Clientes sem telefone identificado (ex.: mesa sem cadastro) não entram no CRM.</p>
    </div>
  )
}
