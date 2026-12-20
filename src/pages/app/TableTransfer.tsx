// Transferências e correções da comanda (ORDENA Comandas, fase 3): trocar a comanda de mesa ou de
// número de comanda, mover itens para outra comanda/mesa e corrigir ou remover itens com motivo.
// Só Gerente/Proprietário (tables.manage); o servidor (0045) valida tudo e grava a linha do tempo.
import { useState } from 'react'
import { ArrowRightLeft, Minus, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { money } from '@/lib/format'
import type { BoardTable, SessionDetail } from '@/lib/tables'
import { reasonIssue, type Bill } from '@/lib/tableBill'
import { correctableItems, movableItems, moveTargets, optionalReasonIssue, overpaidAfter, parseTabNumber, pickedPayload, pickedSummary,
  tabLabel } from '@/lib/tableTransfer'
import { Alert, Button, cn, Field, Input, Modal, Select, SkeletonList } from '@/components/ui'
import { useAction } from '@/components/gates'
import { useBill } from './TableBill'

export function Stepper({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" aria-label="Diminuir" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}
        className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-stone-800 active:bg-stone-100 disabled:border-line disabled:text-stone-300"><Minus className="size-4" /></button>
      <span className="tabular w-7 text-center font-semibold" aria-live="polite">{value}</span>
      <button type="button" aria-label="Aumentar" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}
        className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-stone-800 active:bg-stone-100 disabled:border-line disabled:text-stone-300"><Plus className="size-4" /></button>
    </div>
  )
}

function ReasonField({ value, onChange, required }: { value: string; onChange: (v: string) => void; required?: boolean }) {
  const err = required ? (value ? reasonIssue(value) : null) : optionalReasonIssue(value)
  return (
    <Field label={required ? 'Motivo' : 'Motivo (opcional)'} error={err ?? undefined} hint="Fica registrado com seu nome no histórico da comanda.">
      <Input maxLength={200} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={required ? 'Ex.: lançado a mais, cliente desistiu' : 'Ex.: cliente pediu outra mesa'} />
    </Field>
  )
}

// ---- Trocar a comanda inteira de lugar -------------------------------------------------------------

export function TransferSession({ detail, tables, onClose, onMoved }:
  { detail: SessionDetail; tables: BoardTable[]; onClose: () => void; onMoved: () => void }) {
  const run = useAction()
  const { free } = moveTargets(tables, detail.table?.id)
  const [reason, setReason] = useState('')
  const [tab, setTab] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const rErr = optionalReasonIssue(reason)
  const n = parseTabNumber(tab)
  async function move(key: string, args: { p_table?: string; p_tab_number?: number }, label: string) {
    setSaving(key)
    const r = await run(() => supabase.rpc('transfer_session', { p_session: detail.id, p_table: null, p_tab_number: null, ...args, p_reason: reason.trim() || null }),
      `Comanda movida para ${label}`)
    setSaving(null)
    if (r) onMoved()
  }
  return (
    <Modal open onClose={onClose} title={`Trocar ${detail.table?.label ?? 'mesa'} de lugar`}>
      <div className="space-y-4">
        <p className="text-sm text-stone-600">A comanda inteira muda de lugar: rodadas, pagamentos, desconto e histórico vão junto.</p>
        <ReasonField value={reason} onChange={setReason} />
        <section aria-label="Mesas livres" className="space-y-2">
          <h3 className="text-sm font-semibold">Mesas livres</h3>
          {!free.length ? <p className="text-sm text-stone-600">Não há mesa livre agora.</p> : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {free.map((x) => <Button key={x.id} variant="secondary" className="min-h-12" loading={saving === x.id} disabled={!!saving || !!rErr}
                onClick={() => move(x.id, { p_table: x.id }, x.label)}>{x.label}</Button>)}
            </div>
          )}
        </section>
        <section aria-label="Comanda numerada" className="space-y-2">
          <h3 className="text-sm font-semibold">Ou para um número de comanda livre</h3>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-36"><Field label="Número da comanda" error={tab && !n ? 'De 1 a 9999.' : undefined}>
              <Input inputMode="numeric" value={tab} onChange={(e) => setTab(e.target.value)} placeholder="Ex.: 12" /></Field></div>
            <Button variant="secondary" className="min-h-11" loading={saving === 'tab'} disabled={!n || !!saving || !!rErr}
              onClick={() => n && move('tab', { p_tab_number: n }, tabLabel(n))}>Levar para a comanda</Button>
          </div>
        </section>
      </div>
    </Modal>
  )
}

// ---- Mover itens para outra comanda ou mesa --------------------------------------------------------

export function MoveItems({ sessionId, label, tables, currentTableId, onClose, onMoved }:
  { sessionId: string; label: string; tables: BoardTable[]; currentTableId?: string | null; onClose: () => void; onMoved: () => void }) {
  const bill = useBill(sessionId)
  return (
    <Modal open wide onClose={onClose} title={`Mover itens · ${label}`}>
      {!bill.data ? (bill.error ? <Alert tone="danger" title="Não foi possível carregar a conta">{bill.error}</Alert> : <SkeletonList rows={2} label="Carregando os itens…" />)
        : <MoveItemsForm bill={bill.data} sessionId={sessionId} tables={tables} currentTableId={currentTableId} onMoved={onMoved} />}
    </Modal>
  )
}

function MoveItemsForm({ bill, sessionId, tables, currentTableId, onMoved }:
  { bill: Bill; sessionId: string; tables: BoardTable[]; currentTableId?: string | null; onMoved: () => void }) {
  const run = useAction()
  const items = movableItems(bill)
  const { open, free } = moveTargets(tables, currentTableId)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [target, setTarget] = useState('')
  const [tab, setTab] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const sum = pickedSummary(items, picked)
  const n = parseTabNumber(tab)
  const rErr = optionalReasonIssue(reason)
  const overpaid = sum.units > 0 && overpaidAfter(bill, sum.value)
  const dest = target === 'tab' ? (n ? { args: { p_target_tab_number: n }, label: tabLabel(n) } : null)
    : target.startsWith('session:') ? (() => { const t = open.find((x) => x.session?.id === target.slice(8)); return t ? { args: { p_target_session: t.session!.id }, label: t.label } : null })()
    : target.startsWith('table:') ? (() => { const t = free.find((x) => x.id === target.slice(6)); return t ? { args: { p_target_table: t.id }, label: t.label } : null })()
    : null
  const issue = !sum.units ? 'Escolha os itens que vão mudar de comanda.' : !dest ? (target === 'tab' ? 'Informe o número da comanda (1 a 9999).' : 'Escolha o destino.')
    : overpaid ? 'Com essa mudança a conta fica menor que o já pago. Estorne um pagamento antes.' : rErr
  async function save() {
    if (!dest) return
    setSaving(true)
    const r = await run(() => supabase.rpc('move_table_items', { p_session: sessionId, p_items: pickedPayload(picked), p_target_session: null,
      p_target_table: null, p_target_tab_number: null, ...dest.args, p_reason: reason.trim() || null }),
    `${sum.units} ${sum.units > 1 ? 'itens movidos' : 'item movido'} para ${dest.label}`)
    setSaving(false)
    if (r) onMoved()
  }
  if (!items.length) return <p className="text-sm text-stone-600">Não há itens que possam mudar de comanda: rodadas pagas e itens já pagos ficam onde estão.</p>
  return (
    <div className="space-y-4">
      <ul className="space-y-2" aria-label="Itens para mover">
        {items.map((i) => {
          const q = picked[i.id] ?? 0
          return (
            <li key={i.id} className={cn('flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-2 text-sm', q > 0 && 'border-brand-300 bg-brand-50/40')}>
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <input type="checkbox" className="size-5" checked={q > 0} onChange={(e) => setPicked((p) => ({ ...p, [i.id]: e.target.checked ? i.left : 0 }))} />
                <span><span className="font-semibold tabular">{i.left}x</span> {i.name} <span className="text-stone-500">· rodada #{i.round} · {money((i.total * i.left) / i.quantity)}</span>
                  {i.paid_quantity > 0 && <span className="block text-xs text-stone-500">{i.paid_quantity} já pago fica nesta comanda</span>}</span>
              </label>
              {q > 0 && i.left > 1 && <Stepper label={`Quantidade de ${i.name} a mover`} value={q} min={1} max={i.left} onChange={(v) => setPicked((p) => ({ ...p, [i.id]: v }))} />}
            </li>
          )
        })}
      </ul>
      <Field label="Para onde">
        <Select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Escolha o destino…</option>
          {open.length > 0 && <optgroup label="Comandas abertas">{open.map((t) => <option key={t.id} value={`session:${t.session!.id}`}>{t.label}{t.session?.customer_name ? ` · ${t.session.customer_name}` : ''}</option>)}</optgroup>}
          {free.length > 0 && <optgroup label="Mesas livres (abre a mesa)">{free.map((t) => <option key={t.id} value={`table:${t.id}`}>{t.label}</option>)}</optgroup>}
          <option value="tab">Número de comanda…</option>
        </Select>
      </Field>
      {target === 'tab' && <div className="w-40"><Field label="Número da comanda" error={tab && !n ? 'De 1 a 9999.' : undefined}>
        <Input inputMode="numeric" value={tab} onChange={(e) => setTab(e.target.value)} placeholder="Ex.: 12" /></Field></div>}
      <ReasonField value={reason} onChange={setReason} />
      {sum.units > 0 && <p className="text-sm text-stone-700" aria-live="polite">{sum.units} {sum.units > 1 ? 'itens' : 'item'} · {money(sum.value)} saem desta conta.</p>}
      {issue && sum.units > 0 && <p className="text-sm text-warning-800" role="status">{issue}</p>}
      <Button className="min-h-11 w-full sm:w-auto" loading={saving} disabled={!!issue} onClick={save}>
        <ArrowRightLeft className="size-4" aria-hidden />{dest ? `Mover para ${dest.label}` : 'Mover itens'}</Button>
    </div>
  )
}

// ---- Corrigir ou remover itens -----------------------------------------------------------------------

export function CorrectItems({ sessionId, label, onClose, onChanged }: { sessionId: string; label: string; onClose: () => void; onChanged: () => void }) {
  const bill = useBill(sessionId)
  return (
    <Modal open onClose={onClose} title={`Corrigir itens · ${label}`}>
      {!bill.data ? (bill.error ? <Alert tone="danger" title="Não foi possível carregar a conta">{bill.error}</Alert> : <SkeletonList rows={2} label="Carregando os itens…" />)
        : <CorrectForm bill={bill.data} onDone={() => { bill.reload(); onChanged() }} />}
    </Modal>
  )
}

function CorrectForm({ bill, onDone }: { bill: Bill; onDone: () => void }) {
  const run = useAction()
  const items = correctableItems(bill)
  const [id, setId] = useState<string | null>(null)
  const [qty, setQty] = useState(0)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const item = items.find((i) => i.id === id) ?? null
  const removed = item ? (item.total * (item.quantity - qty)) / item.quantity : 0
  const overpaid = !!item && overpaidAfter(bill, removed)
  const rErr = reasonIssue(reason)
  function choose(next: string) {
    const it = items.find((i) => i.id === next)
    setId(next); setQty(it ? Math.max(it.min, it.quantity - 1) : 0)
  }
  async function save() {
    if (!item) return
    setSaving(true)
    const msg = qty === 0 ? (item.alone ? `Rodada #${item.round} cancelada` : `${item.name} removido`) : `${item.name} corrigido para ${qty}`
    const r = await run(() => supabase.rpc('correct_table_item', { p_item: item.id, p_quantity: qty, p_reason: reason.trim() }), msg)
    setSaving(false)
    if (r) { setId(null); setReason(''); onDone() }
  }
  if (!items.length) return <p className="text-sm text-stone-600">Não há itens para corrigir: rodadas pagas e itens já pagos não mudam. Para cobrar a mais, lance uma rodada nova.</p>
  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">Diminua a quantidade ou remova um item lançado errado. Para aumentar, lance uma rodada nova.</p>
      <fieldset className="space-y-2">
        <legend className="sr-only">Item a corrigir</legend>
        {items.map((i) => (
          <label key={i.id} className={cn('flex cursor-pointer items-center gap-2 rounded-control border border-line p-2 text-sm', id === i.id && 'border-brand-300 bg-brand-50/40')}>
            <input type="radio" name="corrigir-item" className="size-5" checked={id === i.id} onChange={() => choose(i.id)} />
            <span className="flex-1"><span className="font-semibold tabular">{i.quantity}x</span> {i.name} <span className="text-stone-500">· rodada #{i.round}</span>
              {i.paid_quantity > 0 && <span className="block text-xs text-stone-500">{i.paid_quantity} já pago por itens</span>}</span>
            <span className="tabular text-stone-700">{money(i.total)}</span>
          </label>
        ))}
      </fieldset>
      {item && (
        <section aria-label="Correção" className="space-y-3 rounded-card border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">Nova quantidade de {item.name}</span>
            <Stepper label={`Nova quantidade de ${item.name}`} value={qty} min={item.min} max={item.quantity - 1} onChange={setQty} />
          </div>
          {qty === 0 && item.alone && <Alert tone="warning" title={`A rodada #${item.round} será cancelada`}>É o único item dela. O cancelamento fica no histórico do pedido e o estoque volta, se houver baixa.</Alert>}
          <ReasonField value={reason} onChange={setReason} required />
          <p className="text-sm text-stone-700" aria-live="polite">A conta diminui {money(removed)}.</p>
          {overpaid && <p className="text-sm text-warning-800" role="status">Com essa correção a conta fica menor que o já pago. Estorne um pagamento antes.</p>}
          <Button variant={qty === 0 ? 'danger' : 'primary'} className="min-h-11" loading={saving} disabled={!!rErr || overpaid} onClick={save}>
            {qty === 0 ? (item.alone ? 'Cancelar a rodada' : 'Remover item') : `Corrigir para ${qty}`}</Button>
        </section>
      )}
    </div>
  )
}
