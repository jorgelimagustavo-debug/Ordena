// Peças reutilizadas pelas seções do CONNECT CRM.
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download, MessageCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useAction } from '@/components/gates'
import { Badge, Button, cn, Input, SegmentedControl, Table } from '@/components/ui'
import { date, money } from '@/lib/format'
import { whatsappUrl } from '@/lib/whatsapp'
import { contactable, formatPhone, PERIODS, SEGMENTS, toCsv, type CrmCustomer, type PeriodPreset, type Segment } from '@/lib/crm'
import { useCrm } from './context'

export function SegmentBadges({ c, max = 3 }: { c: CrmCustomer; max?: number }) {
  if (!c.orders_count) return <Badge>Sem pedidos</Badge>
  const segs = c.segments.slice(0, max)
  return <span className="inline-flex flex-wrap gap-1">{c.tier && <Badge tone="orange">{c.tier}</Badge>}
    {segs.filter((s) => s !== 'vip').map((s) => <Badge key={s} tone={SEGMENTS[s].tone}>{SEGMENTS[s].label}</Badge>)}
    {!segs.length && !c.tier && <span className="text-xs text-stone-500">sem segmento</span>}</span>
}

/** Abre o WhatsApp com o texto pronto e registra o contato na linha do tempo (quem tem crm.edit).
 *  Mensagem de marketing (campanha, recuperação, aniversário) só com consentimento registrado (LGPD). */
export function ContactButton({ c, message, kind = 'whatsapp', campaignId, couponId, marketing = true, label = 'WhatsApp', note, onLogged, className }: {
  c: CrmCustomer; message: string; kind?: 'whatsapp' | 'birthday' | 'campaign'; campaignId?: string | null; couponId?: string | null
  marketing?: boolean; label?: string; note?: string; onLogged?: () => void; className?: string }) {
  const t = useTenant()
  const state = contactable(c)
  const blocked = marketing ? state !== 'ok' : state === 'invalid_phone'
  if (blocked) {
    return <span className={cn('text-xs text-stone-500', className)} data-testid="crm-contact-blocked"
      title={state === 'no_consent' ? 'O cliente não autorizou contato de marketing (LGPD). Registre a autorização no cadastro, se ele der.' : 'Telefone sem WhatsApp válido'}>
      {state === 'no_consent' ? 'Sem autorização de contato' : 'WhatsApp inválido'}</span>
  }
  const log = async () => {
    if (!t.can('crm.edit')) return
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase.from('customer_interactions').insert({ tenant_id: t.tenant.tenant_id, customer_id: c.id, type: kind,
      content: note ?? 'Mensagem preparada e aberta no WhatsApp', campaign_id: campaignId ?? null, coupon_id: couponId ?? null, created_by: u.user?.id })
    if (!error) onLogged?.()
  }
  return (
    <a href={whatsappUrl(c.phone, message)} target="_blank" rel="noreferrer" onClick={() => void log()} data-testid="crm-contact"
      className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-control border border-success-200 bg-success-50 px-2.5 text-sm font-medium text-success-700 hover:bg-success-100 pointer-coarse:min-h-11', className)}>
      <MessageCircle className="size-4" aria-hidden />{label}</a>
  )
}

export function PeriodFilter({ value, onChange, custom, onCustom }: { value: PeriodPreset; onChange: (p: PeriodPreset) => void
  custom: { from: string; to: string }; onCustom: (c: { from: string; to: string }) => void }) {
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <SegmentedControl className="max-w-full overflow-x-auto" label="Período" value={value} onChange={onChange} options={(Object.keys(PERIODS) as PeriodPreset[]).map((p) => ({ value: p, label: PERIODS[p] }))} />
      {value === 'custom' && <span className="flex items-center gap-1 text-sm">
        <Input type="date" aria-label="De" value={custom.from} onChange={(e) => onCustom({ ...custom, from: e.target.value })} className="w-40" />
        até <Input type="date" aria-label="Até" value={custom.to} onChange={(e) => onCustom({ ...custom, to: e.target.value })} className="w-40" /></span>}
    </div>
  )
}

/** Exporta CSV (permissão crm.export) e registra a exportação no log de auditoria da loja. */
export function ExportButton({ kind, filename, head, rows }: { kind: string; filename: string; head: string[]; rows: () => (string | number | null)[][] }) {
  const t = useTenant()
  const run = useAction()
  if (!t.can('crm.export')) return null
  return (
    <Button variant="secondary" onClick={async () => {
      const data = rows()
      const ok = await run(() => supabase.rpc('crm_log_export', { p_tenant: t.tenant.tenant_id, p_kind: kind, p_rows: data.length }))
      if (ok === undefined) return
      const blob = new Blob([toCsv(head, data)], { type: 'text/csv;charset=utf-8' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); URL.revokeObjectURL(a.href)
    }}><Download className="size-4" aria-hidden />Exportar CSV</Button>
  )
}

export const customerCsv = (list: CrmCustomer[]) => list.map((c) => [c.name, formatPhone(c.phone), c.email ?? '', c.orders_count, c.total_spent,
  c.avgTicket ?? '', c.last_order_at ? date(c.last_order_at) : '', c.daysSince ?? '', c.tier ?? '', c.segments.map((s) => SEGMENTS[s].label).join(', '),
  c.consent ? 'sim' : 'não'])
export const CUSTOMER_CSV_HEAD = ['Nome', 'Telefone', 'E-mail', 'Pedidos', 'Total gasto', 'Ticket médio', 'Último pedido', 'Dias sem comprar', 'Categoria VIP', 'Segmentos', 'Autoriza contato']

/** Tabela padrão de clientes, com coluna extra opcional (ação ou informação). */
export function CustomerTable({ list, extra, extraHead, limit = 200, testId = 'crm-customer-row' }: { list: CrmCustomer[]
  extra?: (c: CrmCustomer) => ReactNode; extraHead?: string; limit?: number; testId?: string }) {
  const t = useTenant()
  const [shown, setShown] = useState(limit)
  const base = `/app/${t.tenant.slug}/crm/clientes`
  return (
    <>
      <Table head={['Cliente', 'Segmentos', 'Pedidos', 'Total gasto', 'Último pedido', ...(extra ? [extraHead ?? ''] : [])]}>
        {list.slice(0, shown).map((c) => (
          <tr key={c.id} data-testid={testId}>
            <td className="px-3 py-2"><Link className="font-medium text-ink underline-offset-2 hover:underline" to={`${base}/${c.id}`}>{c.name}</Link>
              <p className="text-xs text-stone-500">{formatPhone(c.phone)}</p></td>
            <td className="px-3 py-2"><SegmentBadges c={c} /></td>
            <td className="tabular px-3 py-2">{c.orders_count}</td>
            <td className="tabular px-3 py-2">{money(c.total_spent)}</td>
            <td className="px-3 py-2">{c.last_order_at ? <>{date(c.last_order_at)}<p className="text-xs text-stone-500">há {c.daysSince} dia{c.daysSince === 1 ? '' : 's'}</p></> : '—'}</td>
            {extra && <td className="px-3 py-2">{extra(c)}</td>}
          </tr>
        ))}
      </Table>
      {list.length > shown && <div className="mt-3 text-center"><Button variant="ghost" onClick={() => setShown(shown + 200)}>Mostrar mais ({list.length - shown})</Button></div>}
    </>
  )
}

export function SegmentCard({ seg, count, total, active, onClick }: { seg: Segment; count: number; total?: number; active?: boolean; onClick?: () => void }) {
  const { settings } = useCrm()
  const s = SEGMENTS[seg]
  return (
    <button type="button" onClick={onClick} aria-pressed={active} data-testid={`crm-seg-${seg}`}
      className={cn('rounded-card border bg-white p-3 text-left transition-colors hover:border-stone-400', active ? 'border-ink ring-1 ring-ink' : 'border-line')}>
      <p className="text-xs font-medium text-stone-500">{s.label}</p>
      <p className="tabular text-2xl font-semibold text-ink">{count}</p>
      <p className="text-[11px] leading-tight text-stone-500">{s.hint(settings)}</p>
      {total !== undefined && <p className="tabular mt-1 text-xs text-stone-600">{money(total)} em compras</p>}
    </button>
  )
}

export const Insufficient = ({ children }: { children: ReactNode }) => <p className="text-sm text-stone-500" data-testid="crm-insufficient">{children}</p>
