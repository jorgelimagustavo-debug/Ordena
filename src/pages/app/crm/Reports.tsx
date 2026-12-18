// Relatórios: indicadores do período com comparação, evolução de 12 meses e receita por segmento.
// Tudo vem de pedidos reais (crm_period) e da base classificada; sem dados, mostra o vazio.
import { useState } from 'react'
import { useTenant } from '@/lib/tenant'
import { money } from '@/lib/format'
import { Card, LoadError, Skeleton, Stat, Table } from '@/components/ui'
import { pct, revenueBySegment, SEGMENTS, snapshot, type PeriodPreset } from '@/lib/crm'
import { useCrm } from './context'
import { ExportButton, Insufficient, PeriodFilter } from './parts'
import { Delta, usePeriod } from './Overview'

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1] ?? m}/${m.slice(2, 4)}`

function Bars({ rows, value, fmt, label }: { rows: { month: string }[]; value: (r: never) => number; fmt: (n: number) => string; label: string }) {
  const vals = rows.map((r) => value(r as never))
  const max = Math.max(...vals, 0)
  return (
    <figure aria-label={label} className="min-w-0">
      <figcaption className="mb-2 text-xs font-medium text-stone-600">{label}</figcaption>
      <div className="flex h-36 items-end gap-1">
        {rows.map((r, i) => (
          <div key={r.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${monthLabel(r.month)}: ${fmt(vals[i])}`}>
            <span className="tabular hidden text-[10px] text-stone-500 sm:block">{vals[i] ? fmt(vals[i]) : ''}</span>
            <div className="w-full rounded-t bg-brand-500" style={{ height: max ? `${Math.max(2, (vals[i] / max) * 100)}%` : '2px', opacity: vals[i] ? 1 : 0.25 }} />
            <span className="max-w-full truncate text-[10px] text-stone-500"><span className="sm:hidden">{monthLabel(r.month).slice(0, 1)}</span><span className="max-sm:hidden">{monthLabel(r.month)}</span></span>
          </div>
        ))}
      </div>
    </figure>
  )
}

export default function Reports() {
  const crm = useCrm()
  const t = useTenant()
  const [preset, setPreset] = useState<PeriodPreset>('30d')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const p = usePeriod(preset, custom)
  const s = snapshot(crm.customers, crm.total)
  const seg = revenueBySegment(crm.customers)
  const cur = p.data?.current
  const prev = p.data?.previous
  const evo = p.data?.evolution ?? []
  const shortMoney = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace('.', ',') : String(Math.round(n)))
  const repurchase = cur && cur.buyers ? cur.returning / cur.buyers : null
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodFilter value={preset} onChange={setPreset} custom={custom} onCustom={setCustom} />
        {cur && t.can('crm.export') && <ExportButton kind="report" filename="relatorio-crm.csv" head={['Indicador', 'Período', 'Período anterior']}
          rows={() => [['Pedidos', cur.orders, prev?.orders ?? ''], ['Receita', cur.revenue, prev?.revenue ?? ''], ['Clientes que compraram', cur.buyers, prev?.buyers ?? ''],
            ['Clientes novos', cur.new, prev?.new ?? ''], ['Clientes recorrentes', cur.returning, prev?.returning ?? ''], ['Clientes recuperados', cur.recovered, prev?.recovered ?? ''],
            ['Compraram 2+ vezes no período', cur.repeat_in_period, prev?.repeat_in_period ?? ''],
            ...seg.map((r) => [`Receita total · ${SEGMENTS[r.segment].label}`, r.total, ''] as (string | number)[])]} />}
      </div>
      {preset === 'custom' && !p.range && <p className="text-sm text-stone-600">Escolha início e fim (até 365 dias).</p>}
      {p.error && !p.data ? <LoadError message={p.error} onRetry={p.reload} /> : !cur || !prev ? (p.range ? <Skeleton className="h-28" /> : null) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="crm-report-period">
          <Stat label="Clientes novos" value={<span data-testid="crm-rep-new">{cur.new}</span>} hint={<Delta cur={cur.new} prev={prev.new} />} />
          <Stat label="Clientes recorrentes" value={cur.returning} hint={<Delta cur={cur.returning} prev={prev.returning} />} />
          <Stat label="Clientes recuperados" value={<span data-testid="crm-rep-recovered">{cur.recovered}</span>} hint={<>Voltaram após {crm.settings.inactive_days}+ dias · <Delta cur={cur.recovered} prev={prev.recovered} /></>} />
          <Stat label="Taxa de recompra no período" value={pct(repurchase)} hint="Recorrentes ÷ clientes que compraram" />
          <Stat label="Receita" value={<span data-testid="crm-rep-revenue">{money(cur.revenue)}</span>} hint={<Delta cur={cur.revenue} prev={prev.revenue} money />} />
          <Stat label="Pedidos" value={cur.orders} hint={<Delta cur={cur.orders} prev={prev.orders} />} />
          <Stat label="Ticket médio por pedido" value={cur.orders ? money(cur.revenue / cur.orders) : '—'} hint={prev.orders ? `antes: ${money(prev.revenue / prev.orders)}` : undefined} />
          <Stat label="Ticket médio por cliente" value={cur.buyers ? money(cur.revenue / cur.buyers) : '—'} hint={prev.buyers ? `antes: ${money(prev.revenue / prev.buyers)}` : undefined} />
        </div>
      )}

      <Card title="Evolução (12 meses)">
        {!evo.some((r) => r.buyers || r.new) ? <Insufficient>Ainda não há pedidos suficientes para mostrar a evolução.</Insufficient> : (
          <div className="grid gap-6 md:grid-cols-3" data-testid="crm-report-evolution">
            <Bars label="Clientes novos por mês" rows={evo} value={(r: { new: number }) => r.new} fmt={String} />
            <Bars label="Clientes que compraram" rows={evo} value={(r: { buyers: number }) => r.buyers} fmt={String} />
            <Bars label="Receita (R$)" rows={evo} value={(r: { revenue: number }) => r.revenue} fmt={shortMoney} />
          </div>
        )}
      </Card>

      <Card title="Base atual por segmento">
        <Table head={['Segmento', 'Clientes', 'Compras acumuladas', '% da receita']}>
          {seg.map((r) => (
            <tr key={r.segment} data-testid={`crm-rep-seg-${r.segment}`}>
              <td className="px-3 py-2">{SEGMENTS[r.segment].label}</td>
              <td className="tabular px-3 py-2">{r.customers}</td>
              <td className="tabular px-3 py-2">{money(r.total)}</td>
              <td className="tabular px-3 py-2">{s.totalValue ? pct(r.total / s.totalValue) : '—'}</td>
            </tr>))}
        </Table>
        <p className="mt-2 text-xs text-stone-500">Um cliente pode estar em mais de um segmento, então as linhas não somam 100%. Base: {s.withOrders} clientes com pedido, {s.inactive} inativos, frequência média {s.avgGap === null ? '—' : `${String(s.avgGap).replace('.', ',')} dias`}, ticket médio {s.avgTicket === null ? '—' : money(s.avgTicket)}.</p>
      </Card>
    </div>
  )
}
