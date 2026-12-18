// Recuperação de clientes: quem não compra há X dias (períodos configuráveis), contato pelo WhatsApp
// e seleção para preparar campanha ou atribuir cupom.
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTenant } from '@/lib/tenant'
import { Button, Card, Checkbox, SegmentedControl, Table } from '@/components/ui'
import { date, money } from '@/lib/format'
import { contactable, formatPhone, messageVars, recoveryBucket, renderMessage } from '@/lib/crm'
import { useCrm } from './context'
import { ContactButton, ExportButton } from './parts'
import { GrantCoupon } from './Coupons'

export const RECOVERY_TEXT = 'Oi, {{nome_cliente}}! Sentimos sua falta aqui na {{nome_loja}}. Que tal pedir de novo? {{link_loja}}'

export default function Recovery() {
  const crm = useCrm()
  const t = useTenant()
  const nav = useNavigate()
  const windows = crm.settings.recovery_windows
  const [min, setMin] = useState(windows[0] ?? 30)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [granting, setGranting] = useState(false)
  const list = useMemo(() => crm.customers.filter((c) => c.daysSince !== null && c.daysSince >= min).sort((a, b) => b.total_spent - a.total_spent),
    [crm.customers, min])
  const counts = windows.map((w) => ({ w, n: crm.customers.filter((c) => c.daysSince !== null && c.daysSince >= w).length }))
  const chosen = list.filter((c) => sel.has(c.id))
  const toggle = (id: string, v: boolean) => { const s = new Set(sel); if (v) s.add(id); else s.delete(id); setSel(s) }
  const base = `/app/${t.tenant.slug}/crm`
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl label="Sem comprar há" value={String(min)} onChange={(v) => { setMin(Number(v)); setSel(new Set()) }}
          options={counts.map((x) => ({ value: String(x.w), label: <span>{x.w}+ dias <span className="tabular text-stone-500">({x.n})</span></span> }))} />
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportButton kind="recovery" filename={`recuperacao-${min}d.csv`} head={['Nome', 'Telefone', 'Última compra', 'Dias sem comprar', 'Pedidos', 'Total gasto', 'Autoriza contato']}
            rows={() => list.map((c) => [c.name, formatPhone(c.phone), date(c.last_order_at), c.daysSince, c.orders_count, c.total_spent, c.consent ? 'sim' : 'não'])} />
          {t.can('crm.edit') && t.can('coupons.manage') && <Button variant="secondary" disabled={!chosen.length} onClick={() => setGranting(true)}>Atribuir cupom ({chosen.length})</Button>}
          {t.can('crm.campaigns') && <Button disabled={!list.length} onClick={() => nav(`${base}/campanhas/nova?publico=recovery&dias=${min}${chosen.length ? `&clientes=${chosen.map((c) => c.id).join(',')}` : ''}`)}>
            Preparar campanha{chosen.length ? ` (${chosen.length})` : ''}</Button>}
        </div>
      </div>
      {!list.length ? <Card><p className="text-sm text-stone-600" data-testid="crm-recovery-empty">Nenhum cliente sem comprar há {min} dias ou mais.</p></Card> : (
        <Table head={[<Checkbox key="all" label={<span className="sr-only">Selecionar todos</span>} checked={chosen.length === list.length} onChange={(v) => setSel(v ? new Set(list.map((c) => c.id)) : new Set())} />,
          'Cliente', 'Última compra', 'Dias sem comprar', 'Compras', 'Total gasto', 'Contato']}>
          {list.slice(0, 300).map((c) => (
            <tr key={c.id} data-testid="crm-recovery-row">
              <td className="px-3 py-2"><Checkbox label={<span className="sr-only">Selecionar {c.name}</span>} checked={sel.has(c.id)} onChange={(v) => toggle(c.id, v)} /></td>
              <td className="px-3 py-2"><Link to={`${base}/clientes/${c.id}`} className="font-medium underline-offset-2 hover:underline">{c.name}</Link>
                {c.tier && <span className="ml-1 text-xs text-brand-700">{c.tier}</span>}</td>
              <td className="px-3 py-2">{date(c.last_order_at)}</td>
              <td className="tabular px-3 py-2" data-testid="crm-recovery-days">{c.daysSince}<span className="text-xs text-stone-500"> · faixa {recoveryBucket(c.daysSince, windows)}+</span></td>
              <td className="tabular px-3 py-2">{c.orders_count}</td>
              <td className="tabular px-3 py-2">{money(c.total_spent)}</td>
              <td className="px-3 py-2"><ContactButton c={c} message={renderMessage(RECOVERY_TEXT, messageVars(c, { name: crm.storeName, link: crm.storeLink }, null, crm.tz))}
                note={`Contato de recuperação (${c.daysSince} dias sem comprar)`} onLogged={() => void crm.reload()} /></td>
            </tr>))}
        </Table>
      )}
      <p className="text-xs text-stone-500">{list.filter((c) => contactable(c) === 'ok').length} de {list.length} autorizam contato de marketing. Períodos em Configurações.</p>
      {granting && <GrantCoupon customers={chosen} reason="recovery" onClose={() => setGranting(false)} onDone={() => { setGranting(false); setSel(new Set()); void crm.reload() }} />}
    </div>
  )
}
