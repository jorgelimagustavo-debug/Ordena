// Conta da comanda (ORDENA Comandas, fase 2): pagamentos parciais e com várias formas, divisão
// (igual, por itens, valor livre), desconto com motivo, taxa de serviço, estorno, fechamento só quitado
// (ou com motivo) e impressão de pré-conta, fechamento e comprovante em 80 mm ou 58 mm.
// Tudo é calculado e validado no servidor (0044); a tela só sugere valores.
import { useMemo, useState } from 'react'
import { Percent, Printer, Receipt, RotateCcw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import type { Paper } from '@/lib/ticket'
import { billHtml, changeFor, equalPartsPaid, isPaid, itemsShare, methodLabel, nextEqualShare, openItems, parseMoney, paymentIssue,
  reasonIssue, SPLIT_LABEL, type Bill, type BillDoc, type BillPayment, type SplitKind } from '@/lib/tableBill'
import { Alert, Badge, Button, cn, Field, Input, Modal, SegmentedControl, SkeletonList, confirmAction, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'

type ThermalPaper = Extract<Paper, '80mm' | '58mm'>
const PAPERS: { value: ThermalPaper; label: string }[] = [{ value: '80mm', label: '80 mm' }, { value: '58mm', label: '58 mm' }]
const brNum = (v: number) => v.toFixed(2).replace('.', ',')

export function useBill(sessionId: string, deps: unknown[] = []) {
  return useData<Bill>(() => supabase.rpc('table_bill', { p_session: sessionId }), [sessionId, ...deps])
}

/** Impressão da pré-conta / fechamento / comprovante na bobina escolhida. */
export function useBillPrinter() {
  const t = useTenant()
  const toast = useToast()
  const print = usePrintSettings(t.tenant.tenant_id)
  const storePaper: ThermalPaper = print.settings.paper === '58mm' ? '58mm' : '80mm'
  const [paper, setPaper] = useState<ThermalPaper | null>(null)
  const current = paper ?? storePaper
  async function printDoc(doc: BillDoc, sessionId: string, payment?: BillPayment) {
    const frame = preparePrintFrame() // no clique, antes de buscar a conta atualizada
    const r = await supabase.rpc('table_bill', { p_session: sessionId })
    if (r.error || !r.data) { toast('Não foi possível carregar a conta para imprimir.', 'error'); return }
    const bill = r.data as Bill
    const html = billHtml(doc, bill, { paper: current, payment })
    const label = doc === 'prebill' ? 'Pré-conta de %s enviada' : doc === 'closing' ? 'Fechamento de %s enviado' : 'Comprovante de %s enviado'
    if (printHtml(html, { kind: 'bill', paper: current, copies: 1 }, frame)) toast(`${label.replace('%s', bill.label)} para a impressora`)
    else toast('A impressão não abriu. Tente de novo.', 'error')
  }
  return { paper: current, setPaper, printDoc }
}

export function PaperPicker({ value, onChange }: { value: ThermalPaper; onChange: (p: ThermalPaper) => void }) {
  return <SegmentedControl label="Bobina" value={value} onChange={onChange} options={PAPERS} />
}

/** Resumo da conta (consumo, desconto, taxa, total, pago e saldo). */
export function BillSummary({ bill, compact }: { bill: Bill; compact?: boolean }) {
  const line = (l: string, v: string, cls = '') => <div className={cn('flex justify-between gap-3', cls)}><dt>{l}</dt><dd className="tabular">{v}</dd></div>
  const open = bill.status === 'open'
  return (
    <dl className={cn('space-y-1 rounded-card bg-stone-50 p-3 text-sm', compact && 'p-2')} aria-label="Resumo da conta">
      {line('Consumo', money(bill.subtotal))}
      {bill.discount > 0 && line(`Desconto${bill.discount_reason ? ` · ${bill.discount_reason}` : ''}`, `− ${money(bill.discount)}`, 'text-success-800')}
      {bill.service_fee > 0 && line(`Taxa de serviço (${brNum(bill.service_pct).replace(',00', '')}%)`, money(bill.service_fee))}
      {line('Total', money(bill.total), 'border-t border-line pt-1 font-semibold text-ink')}
      {bill.paid > 0 && line('Pago', money(bill.paid))}
      <div className="flex items-baseline justify-between gap-3 pt-1">
        <dt className="font-semibold text-ink">{open ? 'Saldo restante' : bill.balance > 0.004 ? 'Saldo não recebido' : 'Saldo'}</dt>
        <dd className={cn('tabular text-xl font-bold', bill.balance > 0.004 ? 'text-ink' : 'text-success-700')} data-testid="saldo-conta">{money(Math.max(bill.balance, 0))}</dd>
      </div>
    </dl>
  )
}

interface PayForm { method: string; split: SplitKind; amount: string; parts: string; tendered: string; picked: Record<string, number> }

/** Diálogo "Fechar conta": registra pagamentos, desconto, taxa, estornos e fecha. Só tables.manage. */
export function BillDialog({ sessionId, title, onClose, onClosed, onChanged }:
  { sessionId: string; title: string; onClose: () => void; onClosed: () => void; onChanged: () => void }) {
  const run = useAction()
  const [tick, setTick] = useState(0)
  const q = useBill(sessionId, [tick])
  const bill = q.data
  const printer = useBillPrinter()
  const methods = useMemo(() => bill?.payment_methods ?? [], [bill])
  const [form, setForm] = useState<PayForm>({ method: '', split: 'amount', amount: '', parts: '2', tendered: '', picked: {} })
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'discount' | 'service' | 'force' | null>(null)
  const [refunding, setRefunding] = useState<string | null>(null)
  const refresh = () => { setTick((n) => n + 1); onChanged() }

  if (!bill) return (
    <Modal open onClose={onClose} title={title}>
      {q.error ? <Alert tone="danger" title="Não foi possível abrir a conta">{q.error}</Alert> : <SkeletonList rows={3} label="Carregando a conta…" />}
    </Modal>
  )

  const method = form.method || (methods.length === 1 ? methods[0] : '')
  const empty = bill.rounds === 0 && bill.paid === 0
  const paidUp = isPaid(bill)
  const parts = Math.max(2, Math.min(50, parseInt(form.parts, 10) || 2))
  const paidParts = equalPartsPaid(bill.payments, parts)
  const suggested = form.split === 'equal' ? nextEqualShare(bill.balance, parts, paidParts)
    : form.split === 'items' ? itemsShare(bill, form.picked) : bill.balance
  const typed = form.split === 'amount' ? parseMoney(form.amount) : null
  const amount = form.split === 'amount' ? (form.amount.trim() ? typed : Math.max(bill.balance, 0)) : suggested
  const tendered = method === 'cash' && form.tendered.trim() ? parseMoney(form.tendered) : null
  const change = method === 'cash' ? changeFor(tendered, amount ?? 0) : 0
  const issue = paidUp ? null : form.split === 'items' && !Object.keys(form.picked).length ? 'Escolha os itens deste pagamento.'
    : paymentIssue(amount, bill.balance, method) ?? (change == null ? 'O valor recebido é menor que o pagamento.' : null)
  const closesNow = !paidUp && amount != null && Math.round(amount * 100) === Math.round(bill.balance * 100)
  const kitchen = bill.pending_kitchen
  const set = (p: Partial<PayForm>) => setForm((f) => ({ ...f, ...p }))

  async function settle() {
    const r = await run(() => supabase.rpc('settle_table', { p_session: sessionId }), 'Conta fechada')
    if (r) onClosed()
  }
  async function pay() {
    if (issue || amount == null) return
    setBusy(true)
    const items = form.split === 'items' ? Object.entries(form.picked).map(([id, quantity]) => ({ id, quantity })) : null
    const r = await run(() => supabase.rpc('add_table_payment', {
      p_session: sessionId, p_amount: amount, p_method: method, p_tendered: tendered, p_split_kind: form.split,
      p_split_parts: form.split === 'equal' ? parts : null, p_items: items,
    }), closesNow ? undefined : `Pagamento de ${money(amount)} registrado`)
    if (r) {
      const left = (r as { balance: number }).balance
      if (closesNow && left <= 0.004 && !kitchen) { await settle(); setBusy(false); return }
      setForm((f) => ({ ...f, amount: '', tendered: '', picked: {} }))
      refresh()
    }
    setBusy(false)
  }
  async function closeEmpty() {
    if (!(await confirmAction({ title: `Liberar ${bill!.label}?`, message: 'A comanda não tem pedidos e será cancelada.', confirmLabel: 'Liberar mesa' }))) return
    const r = await run(() => supabase.rpc('settle_table', { p_session: sessionId }), 'Mesa liberada')
    if (r) onClosed()
  }

  if (empty) return (
    <Modal open onClose={onClose} title={`Liberar ${bill.label}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" onClick={closeEmpty}>Liberar mesa</Button>}>
      <p className="text-sm text-stone-600">Esta comanda não tem pedidos. Liberar a mesa cancela a comanda sem gerar cobrança.</p>
    </Modal>
  )

  const primaryLabel = paidUp ? `Fechar conta · ${money(bill.total)}` : closesNow && !kitchen ? `Fechar conta · ${money(amount ?? 0)}` : `Receber ${money(amount ?? 0)}`
  const primaryDisabled = paidUp ? kitchen : !!issue
  const active = (bill.payments ?? []).filter((p) => p.status === 'paid')
  const refunded = (bill.payments ?? []).filter((p) => p.status === 'refunded')

  return (
    <Modal open wide onClose={onClose} title={title}
      footer={<>
        <Button variant="secondary" className="min-h-11" onClick={() => printer.printDoc('prebill', sessionId)}><Printer className="size-4" aria-hidden />Pré-conta</Button>
        {!paidUp && <Button variant="secondary" className="min-h-11" onClick={() => setPanel(panel === 'force' ? null : 'force')}>Fechar com saldo…</Button>}
        <Button className="min-h-11 flex-1 sm:flex-none" loading={busy} disabled={primaryDisabled}
          onClick={paidUp ? settle : pay}>{primaryLabel}</Button>
      </>}>
      <BillSummary bill={bill} />
      {kitchen && (
        <Alert tone="warning" title="Ainda há rodadas na cozinha">
          A conta pode receber pagamentos agora, mas só fecha quando tudo estiver pronto ou servido.
        </Alert>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" className="min-h-11" aria-expanded={panel === 'discount'} onClick={() => setPanel(panel === 'discount' ? null : 'discount')}>
          <Percent className="size-4" aria-hidden />{bill.discount > 0 ? 'Alterar desconto' : 'Desconto'}</Button>
        <Button variant="secondary" className="min-h-11" aria-expanded={panel === 'service'} onClick={() => setPanel(panel === 'service' ? null : 'service')}>
          <Receipt className="size-4" aria-hidden />Taxa de serviço</Button>
        <PaperPicker value={printer.paper} onChange={printer.setPaper} />
      </div>
      {panel === 'discount' && <DiscountForm bill={bill} sessionId={sessionId} onDone={() => { setPanel(null); refresh() }} />}
      {panel === 'service' && <ServiceForm bill={bill} sessionId={sessionId} onDone={() => { setPanel(null); refresh() }} />}
      {panel === 'force' && <ForceCloseForm bill={bill} sessionId={sessionId} onClosed={onClosed} />}

      {active.length + refunded.length > 0 && (
        <section aria-label="Pagamentos registrados" className="space-y-2">
          <h3 className="text-sm font-semibold">Pagamentos</h3>
          <ul className="divide-y divide-line rounded-card border border-line">
            {[...active, ...refunded].map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm" aria-label={`${methodLabel(p.method)} ${money(p.amount)}${p.status === 'refunded' ? ', estornado' : ''}`}>
                <span className={cn(p.status === 'refunded' && 'text-stone-500 line-through')}>
                  <span className="tabular font-semibold">{money(p.amount)}</span> · {methodLabel(p.method)}
                  {p.change > 0 && <> · troco {money(p.change)}</>}
                  {p.split_kind !== 'amount' && <> · {p.split_kind === 'equal' && p.split_parts ? `1/${p.split_parts}` : SPLIT_LABEL[p.split_kind]}</>}
                </span>
                {p.status === 'refunded' ? <Badge tone="stone">Estornado{p.refund_reason ? ` · ${p.refund_reason}` : ''}</Badge> : (
                  <span className="flex gap-1">
                    <Button variant="ghost" onClick={() => printer.printDoc('receipt', sessionId, p)}><Printer className="size-4" aria-hidden />Comprovante</Button>
                    <Button variant="ghost" aria-expanded={refunding === p.id} onClick={() => setRefunding(refunding === p.id ? null : p.id)}><RotateCcw className="size-4" aria-hidden />Estornar</Button>
                  </span>
                )}
                {refunding === p.id && <RefundForm payment={p} onDone={() => { setRefunding(null); refresh() }} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!paidUp && (
        <section aria-label="Registrar pagamento" className="space-y-3">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Forma de pagamento</legend>
            <div className="grid grid-cols-2 gap-2">
              {methods.map((k) => (
                <button key={k} type="button" aria-pressed={method === k} onClick={() => set({ method: k })}
                  className={cn('min-h-12 rounded-control border px-3 text-sm font-medium', method === k ? 'border-ink bg-ink text-white' : 'border-line bg-white text-stone-700')}>
                  {methodLabel(k)}</button>
              ))}
            </div>
            {methods.includes('pix') && <p className="mt-1 text-xs text-stone-500">Pix é só registro: confira o recebimento no app do banco antes de confirmar.</p>}
          </fieldset>
          <SegmentedControl label="Como pagar" value={form.split} onChange={(v) => set({ split: v, picked: {}, amount: '' })}
            options={[{ value: 'amount', label: 'Valor' }, { value: 'equal', label: 'Dividir igual' }, { value: 'items', label: 'Por itens' }]} />
          {form.split === 'amount' && (
            <Field label="Valor deste pagamento" hint={`Vazio = saldo total (${money(Math.max(bill.balance, 0))}). Pode ser parcial.`}>
              <Input inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} placeholder={brNum(Math.max(bill.balance, 0))} /></Field>
          )}
          {form.split === 'equal' && (
            <Field label="Dividir entre quantas pessoas" hint={`Parte de ${money(suggested)}${paidParts ? ` · ${paidParts} de ${parts} já pagas` : ''}`}>
              <Input inputMode="numeric" maxLength={2} value={form.parts} onChange={(e) => set({ parts: e.target.value.replace(/\D/g, '') })} /></Field>
          )}
          {form.split === 'items' && <ItemsPicker bill={bill} picked={form.picked} onChange={(picked) => set({ picked })} />}
          {method === 'cash' && (
            <Field label="Valor recebido em dinheiro (opcional)" error={change == null ? 'Menor que o pagamento.' : undefined}
              hint={change ? `Troco: ${money(change)}` : 'Preencha para calcular o troco.'}>
              <Input inputMode="decimal" value={form.tendered} onChange={(e) => set({ tendered: e.target.value })} placeholder="Ex.: 50,00" /></Field>
          )}
          {issue && <p className="text-sm text-danger-700" role="status">{issue}</p>}
        </section>
      )}
      {paidUp && <Alert tone="success" title="Conta quitada">Confira e toque em "Fechar conta" para liberar {bill.kind === 'tab' ? 'a comanda' : 'a mesa'}.</Alert>}
      <p className="text-xs text-stone-500">Cada pagamento entra no Financeiro como uma receita. As rodadas não geram receita de novo.</p>
    </Modal>
  )
}

function RefundForm({ payment, onDone }: { payment: BillPayment; onDone: () => void }) {
  const run = useAction()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const err = reasonIssue(reason)
  async function save() {
    setBusy(true)
    const r = await run(() => supabase.rpc('refund_table_payment', { p_payment: payment.id, p_reason: reason.trim() }), 'Pagamento estornado')
    setBusy(false)
    if (r) onDone()
  }
  return (
    <div className="w-full space-y-2 rounded-card bg-stone-50 p-2">
      <Field label={`Motivo do estorno de ${money(payment.amount)}`} error={reason && err ? err : undefined} hint="A receita é cancelada no Financeiro e o valor volta para o saldo.">
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: lançado na forma errada" /></Field>
      <Button variant="danger" className="min-h-11" loading={busy} disabled={!!err} onClick={save}>Confirmar estorno</Button>
    </div>
  )
}

function ItemsPicker({ bill, picked, onChange }: { bill: Bill; picked: Record<string, number>; onChange: (p: Record<string, number>) => void }) {
  const items = openItems(bill)
  if (!items.length) return <p className="text-sm text-stone-600">Todos os itens já foram pagos por itens. Use "Valor" para o restante.</p>
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 text-sm font-semibold">Itens deste pagamento</legend>
      {items.map((i) => {
        const q = picked[i.id] ?? 0
        const setQ = (n: number) => { const next = { ...picked }; if (n > 0) next[i.id] = n; else delete next[i.id]; onChange(next) }
        return (
          <div key={i.id} className="flex items-center justify-between gap-2 rounded-control border border-line p-2 text-sm">
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" className="size-5" checked={q > 0} onChange={(e) => setQ(e.target.checked ? i.left : 0)} />
              <span>{i.left}x {i.name} <span className="text-stone-500">· rodada #{i.round}</span></span>
            </label>
            {q > 0 && i.left > 1 && (
              <Input aria-label={`Quantidade de ${i.name}`} className="w-16" inputMode="numeric" value={String(q)}
                onChange={(e) => setQ(Math.min(i.left, parseInt(e.target.value, 10) || 0))} />
            )}
            <span className="tabular text-stone-700">{money((i.total * (q || i.left)) / i.quantity)}</span>
          </div>
        )
      })}
      <p className="text-xs text-stone-500">O valor final inclui a parte da taxa e do desconto e é confirmado pelo sistema.</p>
    </fieldset>
  )
}

function DiscountForm({ bill, sessionId, onDone }: { bill: Bill; sessionId: string; onDone: () => void }) {
  const run = useAction()
  const [mode, setMode] = useState<'amount' | 'percent'>('amount')
  const [value, setValue] = useState('')
  const [reason, setReason] = useState(bill.discount_reason ?? '')
  const v = parseMoney(value)
  const err = v == null ? (value ? 'Valor inválido.' : null) : mode === 'percent' && v > 100 ? 'Até 100%.' : mode === 'amount' && v > bill.subtotal ? 'Maior que o consumo.' : null
  const rErr = v && v > 0 ? reasonIssue(reason) : null
  async function save(remove = false) {
    const r = await run(() => supabase.rpc('set_table_discount', remove
      ? { p_session: sessionId, p_amount: 0, p_percent: null, p_reason: null }
      : { p_session: sessionId, p_amount: mode === 'amount' ? v : null, p_percent: mode === 'percent' ? v : null, p_reason: reason.trim() }),
    remove ? 'Desconto removido' : 'Desconto aplicado')
    if (r) onDone()
  }
  return (
    <section aria-label="Desconto" className="space-y-2 rounded-card border border-line p-3">
      <SegmentedControl label="Tipo de desconto" value={mode} onChange={setMode} options={[{ value: 'amount', label: 'Valor (R$)' }, { value: 'percent', label: 'Porcentagem' }]} />
      <Field label={mode === 'amount' ? 'Desconto em reais' : 'Desconto em %'} error={err ?? undefined}>
        <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === 'amount' ? 'Ex.: 10,00' : 'Ex.: 10'} /></Field>
      <Field label="Motivo do desconto" error={value && rErr ? rErr : undefined} hint="Fica registrado com seu nome na linha do tempo.">
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cliente fiel, demora no pedido" /></Field>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={!v || !!err || !!rErr} onClick={() => save()}>Aplicar desconto</Button>
        {bill.discount > 0 && <Button variant="secondary" className="min-h-11" onClick={() => save(true)}>Remover desconto</Button>}
      </div>
    </section>
  )
}

function ServiceForm({ bill, sessionId, onDone }: { bill: Bill; sessionId: string; onDone: () => void }) {
  const run = useAction()
  const [value, setValue] = useState(bill.service_pct > 0 ? brNum(bill.service_pct) : brNum(bill.settings.service_fee_pct))
  const v = parseMoney(value)
  const err = v == null || v <= 0 || v > 30 ? 'De 0,01 a 30%.' : null
  async function save(pct: number | null, msg: string) {
    const r = await run(() => supabase.rpc('set_table_service_fee', { p_session: sessionId, p_pct: pct }), msg)
    if (r) onDone()
  }
  return (
    <section aria-label="Taxa de serviço" className="space-y-2 rounded-card border border-line p-3">
      <p className="text-sm text-stone-600">
        {bill.settings.service_fee_enabled ? `Padrão da loja: ${brNum(bill.settings.service_fee_pct)}%.` : 'A loja está sem taxa de serviço por padrão.'} A taxa é opcional para o cliente.
      </p>
      <Field label="Taxa desta conta (%)" error={value && err ? err : undefined}>
        <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={!!err} onClick={() => save(v, 'Taxa de serviço aplicada')}>Aplicar taxa</Button>
        {bill.service_pct > 0 && <Button variant="secondary" className="min-h-11" onClick={() => save(0, 'Taxa de serviço retirada')}>Tirar a taxa</Button>}
        {bill.service_custom && <Button variant="ghost" className="min-h-11" onClick={() => save(null, 'Taxa no padrão da loja')}>Voltar ao padrão da loja</Button>}
      </div>
    </section>
  )
}

function ForceCloseForm({ bill, sessionId, onClosed }: { bill: Bill; sessionId: string; onClosed: () => void }) {
  const run = useAction()
  const [reason, setReason] = useState('')
  const err = reasonIssue(reason)
  async function close() {
    if (!(await confirmAction({ title: `Fechar com ${money(bill.balance)} em aberto?`, message: 'O saldo não recebido fica registrado na comanda e na linha do tempo, com o motivo e seu nome. Nenhuma receita é criada para ele.', confirmLabel: 'Fechar com saldo', tone: 'danger' }))) return
    const r = await run(() => supabase.rpc('settle_table', { p_session: sessionId, p_reason: reason.trim() }), 'Conta fechada com saldo')
    if (r) onClosed()
  }
  return (
    <section aria-label="Fechar com saldo" className="space-y-2 rounded-card border border-warning-300 bg-warning-50 p-3">
      <p className="text-sm text-warning-800">Use só em exceções (ex.: cliente saiu sem pagar, cortesia autorizada). Faltam {money(bill.balance)}.</p>
      <Field label="Motivo" error={reason && err ? err : undefined}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cortesia autorizada pelo gerente" /></Field>
      <Button variant="danger" className="min-h-11" disabled={!!err || bill.pending_kitchen} onClick={close}>Fechar com saldo</Button>
    </section>
  )
}

/** Configuração da taxa de serviço da loja (desligada por padrão). */
export function ServiceFeeSettings({ onClose }: { onClose: () => void }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const run = useAction()
  const q = useData<{ service_fee_enabled: boolean; service_fee_pct: number } | null>(() =>
    supabase.from('table_billing_settings').select('service_fee_enabled, service_fee_pct').eq('tenant_id', tid).maybeSingle(), [tid])
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [pct, setPct] = useState<string | null>(null)
  const on = enabled ?? q.data?.service_fee_enabled ?? false
  const text = pct ?? brNum(Number(q.data?.service_fee_pct ?? 10))
  const v = parseMoney(text)
  const err = v == null || v <= 0 || v > 30 ? 'De 0,01 a 30%.' : null
  async function save() {
    const r = await run(() => supabase.rpc('save_table_billing_settings', { p_tenant: tid, p_service_fee_enabled: on, p_service_fee_pct: v }), 'Taxa de serviço salva')
    if (r) onClose()
  }
  return (
    <Modal open onClose={onClose} title="Taxa de serviço"
      footer={<Button className="min-h-11 flex-1 sm:flex-none" disabled={!!err || q.loading} onClick={save}>Salvar</Button>}>
      <p className="text-sm text-stone-600">Vem desligada. Quando ligada, entra automaticamente nas contas das comandas e mesas, sobre o consumo com desconto. Quem fecha a conta pode tirar a taxa de uma conta.</p>
      <SegmentedControl label="Cobrar taxa de serviço" value={on ? 'on' : 'off'} onChange={(x) => setEnabled(x === 'on')}
        options={[{ value: 'off', label: 'Desligada' }, { value: 'on', label: 'Ligada' }]} />
      <Field label="Porcentagem" error={err ?? undefined} hint="Ex.: 10 para 10%.">
        <Input inputMode="decimal" value={text} onChange={(e) => setPct(e.target.value)} disabled={!on} /></Field>
    </Modal>
  )
}
