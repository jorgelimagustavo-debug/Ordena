// Segmentos automáticos (critérios em Configurações) e Clientes VIP por categoria.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTenant } from '@/lib/tenant'
import { ButtonLink, Card } from '@/components/ui'
import { money } from '@/lib/format'
import { revenueBySegment, SEGMENTS, type Segment } from '@/lib/crm'
import { useCrm } from './context'
import { CUSTOMER_CSV_HEAD, customerCsv, CustomerTable, ExportButton, SegmentCard } from './parts'

export default function Segments() {
  const crm = useCrm()
  const t = useTenant()
  const [seg, setSeg] = useState<Segment>('recurrent')
  const rows = revenueBySegment(crm.customers)
  const list = crm.customers.filter((c) => c.segments.includes(seg))
  const base = `/app/${t.tenant.slug}/crm`
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {rows.map((r) => <SegmentCard key={r.segment} seg={r.segment} count={r.customers} total={r.total} active={seg === r.segment} onClick={() => setSeg(r.segment)} />)}
      </div>
      {seg === 'high_ticket' && crm.highTicket === null && <Card><p className="text-sm text-stone-600" data-testid="crm-insufficient">Alto ticket automático precisa de pelo menos 10 clientes com 2+ pedidos. Você pode definir um valor fixo em Configurações.</p></Card>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{SEGMENTS[seg].label}: {list.length} cliente{list.length === 1 ? '' : 's'}</h2>
        <div className="flex gap-2">
          <ExportButton kind="segment" filename={`segmento-${seg}.csv`} head={CUSTOMER_CSV_HEAD} rows={() => customerCsv(list)} />
          {t.can('crm.campaigns') && list.length > 0 && <ButtonLink variant="secondary" to={`${base}/campanhas/nova?publico=${seg}`}>Criar campanha</ButtonLink>}
        </div>
      </div>
      {list.length ? <CustomerTable list={list} /> : <Card><p className="text-sm text-stone-600">Nenhum cliente neste segmento agora.</p></Card>}
      <p className="text-xs text-stone-500">Um cliente pode estar em mais de um segmento. Clientes sem pedidos não são classificados. Critérios em <Link className="underline" to={`${base}/configuracoes`}>Configurações</Link>.</p>
    </div>
  )
}

export function Vip() {
  const crm = useCrm()
  const t = useTenant()
  const tiers = crm.settings.vip_tiers
  const [tier, setTier] = useState<string>(tiers[tiers.length - 1]?.name ?? '')
  const list = crm.customers.filter((c) => c.tier === tier).sort((a, b) => b.total_spent - a.total_spent)
  const base = `/app/${t.tenant.slug}/crm`
  if (!tiers.length) return <Card><p className="text-sm text-stone-600">Nenhuma categoria VIP configurada. Crie em <Link className="underline" to={`${base}/configuracoes`}>Configurações</Link>.</p></Card>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tiers.map((x, i) => {
          const g = crm.customers.filter((c) => c.tier === x.name)
          return (
            <button type="button" key={x.name + i} onClick={() => setTier(x.name)} aria-pressed={tier === x.name} data-testid={`crm-tier-${i}`}
              className={tier === x.name ? 'rounded-card border border-ink bg-white p-3 text-left ring-1 ring-ink' : 'rounded-card border border-line bg-white p-3 text-left hover:border-stone-400'}>
              <p className="text-xs font-semibold text-brand-700">{x.name}</p>
              <p className="tabular text-2xl font-semibold text-ink">{g.length}</p>
              <p className="text-[11px] leading-tight text-stone-500">{x.min_orders}+ pedidos · {money(x.min_spent)}+{x.max_avg_gap_days ? ` · a cada ${x.max_avg_gap_days}d` : ''}{x.min_days_customer ? ` · ${x.min_days_customer}d de casa` : ''}</p>
              <p className="tabular mt-1 text-xs text-stone-600">{money(g.reduce((s, c) => s + c.total_spent, 0))}</p>
            </button>)
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{tier}: {list.length} cliente{list.length === 1 ? '' : 's'}</h2>
        <div className="flex gap-2">
          <ExportButton kind="vip" filename={`vip-${tier}.csv`} head={CUSTOMER_CSV_HEAD} rows={() => customerCsv(list)} />
          {t.can('crm.campaigns') && list.length > 0 && <ButtonLink variant="secondary" to={`${base}/campanhas/nova?publico=vip&categoria=${encodeURIComponent(tier)}`}>Criar campanha</ButtonLink>}
        </div>
      </div>
      {list.length ? <CustomerTable list={list} extraHead="Ticket médio" extra={(c) => <span className="tabular">{c.avgTicket === null ? '—' : money(c.avgTicket)}</span>} />
        : <Card><p className="text-sm text-stone-600">Ninguém nesta categoria ainda.</p></Card>}
      <p className="text-xs text-stone-500">Cada cliente fica na categoria mais alta que alcança (a ordem é a da lista em Configurações).</p>
    </div>
  )
}
