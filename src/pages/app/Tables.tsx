import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRightLeft, BellRing, Check, Minus, Plus, Receipt, Search, Settings2, Trash2, Users, UtensilsCrossed } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money, ORDER_STATUS, PAYMENT_METHODS, paymentLabel } from '@/lib/format'
import { displayPrice, matches, missingGroup, optionPrice, toggleChoice, type SfGroup, type SfProduct } from '@/lib/storefront'
import { activeRounds, addLine, blockingRounds, labelIssue, linesCount, linesTotal, openedFor, quickLabels, roundPayload, setQuantity,
  tableState, tableSummary, type BoardTable, type SessionDetail, type TabLine } from '@/lib/tables'
import { Alert, Badge, Button, cn, Empty, Field, Input, Modal, PageHeader, SkeletonList, Textarea, confirmAction } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface MenuCombo { id: string; name: string; price: number; sold_out_today?: boolean; items: { name: string; quantity: number }[] | null }
interface TableMenu { categories: { id: string; name: string }[]; products: SfProduct[]; combos: MenuCombo[] }
interface TableRow { id: string; label: string; sort_order: number; is_active: boolean }

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const STATE_CARD = { free: 'border-line bg-white', open: 'border-brand-300 bg-brand-50/40', ready: 'border-success-400 bg-success-50' }

export default function Tables() {
  return <FeatureGate feature="order_management" permission="tables.view"><TablesInner /></FeatureGate>
}

function TablesInner() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const canLaunch = t.can('tables.create')
  const canManage = t.can('tables.manage')
  const board = useData<BoardTable[]>(() => supabase.rpc('table_board', { p_tenant: tid }), [tid])
  const [now, setNow] = useState(() => Date.now())
  const [openFor, setOpenFor] = useState<BoardTable | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const reloadBoard = board.reload

  // Atualização ao vivo: comandas (abrir/fechar/transferir) e status das rodadas (sem dados pessoais) + consulta de reserva.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => { reloadBoard(); setTick((n) => n + 1) }
    const ch = supabase.channel(`mesas-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_sessions', filter: `tenant_id=eq.${tid}` }, bump)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_status_history', filter: `tenant_id=eq.${tid}` }, bump)
      .subscribe()
    const poll = setInterval(bump, 20000)
    const clock = setInterval(() => setNow(Date.now()), 30000)
    return () => { supabase.removeChannel(ch); clearInterval(poll); clearInterval(clock) }
  }, [tid, reloadBoard])

  const tables = board.data ?? []
  const busy = tables.filter((x) => x.session).length
  const ready = tables.reduce((n, x) => n + (x.session?.ready ?? 0), 0)

  async function choose(table: BoardTable) {
    if (table.session) { setSessionId(table.session.id); return }
    if (canLaunch) setOpenFor(table)
  }

  return (
    <div>
      <PageHeader title="Mesas"
        subtitle={tables.length ? `${busy} de ${tables.length} ocupadas${ready ? ` · ${ready} ${ready > 1 ? 'rodadas prontas' : 'rodada pronta'} para servir` : ''}` : 'Salão e comandas'}
        actions={canManage && <Button variant="secondary" onClick={() => setManaging(true)}><Settings2 className="size-4" aria-hidden />Gerenciar mesas</Button>} />
      {board.loading && !board.data ? <SkeletonList rows={3} label="Carregando as mesas…" />
        : board.error && !board.data ? <Empty title="Não foi possível carregar as mesas" action={<Button variant="secondary" onClick={reloadBoard}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
        : !tables.length ? (
          <Empty icon={UtensilsCrossed} title="Nenhuma mesa cadastrada"
            action={canManage ? <Button onClick={() => setManaging(true)}>Cadastrar mesas</Button> : undefined}>
            {canManage ? 'Cadastre as mesas do salão para abrir comandas e lançar rodadas pelo celular.' : 'Peça ao gerente ou proprietário para cadastrar as mesas do salão.'}
          </Empty>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label="Mesas do salão">
            {tables.map((x) => {
              const st = tableState(x)
              const s = x.session
              const clickable = !!s || canLaunch
              return (
                <li key={x.id}>
                  <button type="button" disabled={!clickable} onClick={() => choose(x)} aria-label={tableSummary(x, money, now)}
                    className={cn('flex min-h-28 w-full flex-col items-start gap-1 rounded-card border-2 p-3 text-left transition-colors active:scale-[.99] disabled:cursor-default',
                      STATE_CARD[st], clickable && 'hover:border-ink/40')}>
                    <span className="text-lg font-bold leading-tight text-ink">{x.label}</span>
                    {!s ? <span className="text-sm text-stone-500">Livre</span> : (
                      <>
                        <span className="text-sm text-stone-600">{openedFor(s.opened_at, now)}{s.guests ? ` · ${s.guests} ${s.guests > 1 ? 'pessoas' : 'pessoa'}` : ''}</span>
                        <span className="tabular text-base font-semibold text-ink">{money(s.total)}</span>
                        {s.ready > 0 ? <Badge tone="green"><BellRing className="size-3.5" aria-hidden />{s.ready > 1 ? `${s.ready} prontas` : 'Pronta'} para servir</Badge>
                          : s.pending > 0 ? <Badge tone="amber">{s.pending > 1 ? `${s.pending} na cozinha` : 'Na cozinha'}</Badge>
                          : <Badge>{s.rounds ? `${s.rounds} ${s.rounds > 1 ? 'rodadas' : 'rodada'}` : 'Sem pedidos'}</Badge>}
                      </>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

      {openFor && <OpenTable table={openFor} onClose={() => setOpenFor(null)} onOpened={(id) => { setOpenFor(null); reloadBoard(); setSessionId(id) }} />}
      {sessionId && <SessionPanel id={sessionId} tick={tick} tables={tables} onClose={() => setSessionId(null)} onChanged={reloadBoard} />}
      {managing && <ManageTables onClose={() => { setManaging(false); reloadBoard() }} />}
      {!canLaunch && !canManage && tables.length > 0 && <p className="mt-4 text-sm text-stone-500">Seu perfil pode acompanhar as mesas, mas não abrir comandas.</p>}
      {/* contadores de leitura */}
      <span className="sr-only" aria-live="polite">{ready ? `${ready} rodada(s) pronta(s) para servir` : ''}</span>
    </div>
  )
}

function Stepper({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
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

function OpenTable({ table, onClose, onOpened }: { table: BoardTable; onClose: () => void; onOpened: (sessionId: string) => void }) {
  const t = useTenant()
  const run = useAction()
  const [guests, setGuests] = useState(2)
  const [withGuests, setWithGuests] = useState(false)
  const [saving, setSaving] = useState(false)
  async function open() {
    setSaving(true)
    const r = await run(() => supabase.rpc('open_table', { p_tenant: t.tenant.tenant_id, p_table: table.id, p_guests: withGuests ? guests : null }))
    setSaving(false)
    if (r) onOpened((r as { session_id: string }).session_id)
  }
  return (
    <Modal open onClose={onClose} title={`Abrir ${table.label}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} onClick={open}>Abrir mesa</Button>}>
      <p className="text-sm text-stone-600">A comanda fica aberta até o fechamento da conta. Cada rodada lançada vai direto para a cozinha.</p>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" className="size-5 accent-ink" checked={withGuests} onChange={(e) => setWithGuests(e.target.checked)} />
        Informar quantas pessoas
      </label>
      {withGuests && <Stepper label="Pessoas na mesa" value={guests} onChange={setGuests} />}
    </Modal>
  )
}

function SessionPanel({ id, tick, tables, onClose, onChanged }:
  { id: string; tick: number; tables: BoardTable[]; onClose: () => void; onChanged: () => void }) {
  const t = useTenant()
  const run = useAction()
  const detail = useData<SessionDetail>(() => supabase.rpc('table_session_detail', { p_session: id }), [id])
  const reload = detail.reload
  useEffect(() => { if (tick) reload() }, [tick, reload])
  const [composing, setComposing] = useState(false)
  const [closing, setClosing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [serving, setServing] = useState<string | null>(null)
  const d = detail.data
  const canLaunch = t.can('tables.create')
  const canManage = t.can('tables.manage')
  const canServe = t.can('orders.edit')
  const open = d?.status === 'open'
  const refresh = () => { reload(); onChanged() }

  async function serve(orderId: string) {
    setServing(orderId)
    await run(() => supabase.rpc('update_order_status', { p_order: orderId, p_status: 'delivered' }), 'Rodada servida')
    setServing(null); refresh()
  }

  const title = d?.table ? `${d.table.label}` : 'Comanda'
  return (
    <Modal open wide onClose={onClose} title={title}
      footer={open && (canLaunch || canManage) ? <>
        {canManage && <Button variant="secondary" className="min-h-11" onClick={() => setMoving(true)}><ArrowRightLeft className="size-4" aria-hidden />Trocar de mesa</Button>}
        {canManage && <Button variant="secondary" className="min-h-11" onClick={() => setClosing(true)}><Receipt className="size-4" aria-hidden />Fechar conta</Button>}
        {canLaunch && <Button className="min-h-11 flex-1 sm:flex-none" onClick={() => setComposing(true)}><Plus className="size-4" aria-hidden />Lançar itens</Button>}
      </> : undefined}>
      {!d ? (detail.error ? <Alert tone="danger" title="Não foi possível abrir a comanda">{detail.error}</Alert> : <SkeletonList rows={2} label="Carregando a comanda…" />) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="text-sm text-stone-600">
              <p>Aberta às {hhmm(d.opened_at)}{d.guests ? <> · <Users className="inline size-4" aria-hidden /> {d.guests} {d.guests > 1 ? 'pessoas' : 'pessoa'}</> : null}</p>
              {!open && <p className="font-medium text-ink">{d.status === 'closed' ? `Conta fechada${d.payment_method ? ` · ${paymentLabel(d.payment_method)}` : ''}` : 'Comanda cancelada'}</p>}
            </div>
            <p className="text-right"><span className="block text-xs text-stone-500">Total da mesa</span>
              <span className="tabular text-2xl font-bold text-ink" data-testid="total-mesa">{money(d.total)}</span></p>
          </div>
          {!d.rounds.length ? <Empty icon={UtensilsCrossed} title="Nenhuma rodada ainda">{canLaunch && open ? 'Toque em "Lançar itens" para enviar o primeiro pedido da mesa para a cozinha.' : 'Ainda não há pedidos nesta mesa.'}</Empty> : (
            <ol className="space-y-3" aria-label="Rodadas da mesa">
              {d.rounds.map((r, i) => (
                <li key={r.id} aria-label={`Rodada ${i + 1}, pedido #${r.number}, ${ORDER_STATUS[r.status]?.label ?? r.status}`}
                  className={cn('rounded-card border border-line p-3', r.status === 'cancelled' && 'opacity-60', r.status === 'ready' && 'border-success-400 bg-success-50')}>
                  <header className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Rodada {i + 1} · <span className="tabular">#{r.number}</span> · {hhmm(r.created_at)}</span>
                    <Badge tone={ORDER_STATUS[r.status]?.tone}>{r.status === 'ready' ? 'Pronta para servir' : ORDER_STATUS[r.status]?.label ?? r.status}</Badge>
                  </header>
                  <ul className="mt-2 space-y-1 text-sm">
                    {(r.items ?? []).map((it, k) => (
                      <li key={k} className="flex justify-between gap-3">
                        <span><span className="font-semibold tabular">{it.quantity}x</span> {it.name}
                          {(it.addons?.length ?? 0) > 0 && <span className="block pl-6 text-stone-600">+ {it.addons!.map((a) => a.name).join(', ')}</span>}
                          {it.notes && <span className="block pl-6 text-warning-800">Obs.: {it.notes}</span>}</span>
                        <span className={cn('tabular shrink-0 text-stone-700', r.status === 'cancelled' && 'line-through')}>{money(it.total)}</span>
                      </li>
                    ))}
                  </ul>
                  {r.notes && <p className="mt-2 rounded-control bg-warning-50 p-2 text-sm text-warning-800">{r.notes}</p>}
                  {open && r.status === 'ready' && canServe && (
                    <Button variant="secondary" className="mt-3 min-h-11 w-full sm:w-auto" loading={serving === r.id} onClick={() => serve(r.id)}>
                      <Check className="size-4" aria-hidden />Marcar como servida</Button>
                  )}
                </li>
              ))}
            </ol>
          )}
          {open && !canLaunch && !canManage && <p className="text-sm text-stone-500">Seu perfil só acompanha a mesa.</p>}
        </>
      )}
      {composing && d?.table && <RoundComposer sessionId={id} label={d.table.label} onClose={() => setComposing(false)} onSent={() => { setComposing(false); refresh() }} />}
      {closing && d && <CloseBill detail={d} onClose={() => setClosing(false)} onClosed={() => { setClosing(false); refresh(); onClose() }} />}
      {moving && d && <MoveTable detail={d} tables={tables} onClose={() => setMoving(false)} onMoved={() => { setMoving(false); refresh() }} />}
    </Modal>
  )
}

function RoundComposer({ sessionId, label, onClose, onSent }: { sessionId: string; label: string; onClose: () => void; onSent: () => void }) {
  const t = useTenant()
  const run = useAction()
  const menu = useData<TableMenu>(() => supabase.rpc('table_menu', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  const [lines, setLines] = useState<TabLine[]>([])
  const [term, setTerm] = useState('')
  const [cat, setCat] = useState<string>('all')
  const [picking, setPicking] = useState<SfProduct | null>(null)
  const [notes, setNotes] = useState('')
  const [sending, setSending] = useState(false)
  const [said, setSaid] = useState('')
  const listTop = useRef<HTMLDivElement>(null)

  const m = menu.data
  const hasCombos = (m?.combos?.length ?? 0) > 0
  const cats = useMemo(() => (m?.categories ?? []).filter((c) => m!.products.some((p) => p.category_id === c.id)), [m])
  const products = useMemo(() => (m?.products ?? []).filter((p) => (cat === 'all' || p.category_id === cat) && (!term || matches(p, term))), [m, cat, term])
  const combos = useMemo(() => (m?.combos ?? []).filter((c) => (cat === 'all' || cat === 'combos') && (!term || c.name.toLowerCase().includes(term.toLowerCase()))), [m, cat, term])
  const inTab = (pred: (l: TabLine) => boolean) => lines.filter(pred).reduce((s, l) => s + l.quantity, 0)

  function add(l: Omit<TabLine, 'key'>) {
    setLines((cur) => addLine(cur, l))
    setSaid(`${l.quantity}x ${l.name} na rodada`)
  }
  function tapProduct(p: SfProduct) {
    if (p.addon_groups.length) { setPicking(p); return }
    add({ product_id: p.id, name: p.name, unit: p.final_price, quantity: 1, addon_ids: [], addon_names: [], notes: '' })
  }
  async function send() {
    setSending(true)
    const r = await run(() => supabase.rpc('add_table_round', { p_session: sessionId, p_items: roundPayload(lines), p_notes: notes.trim() || null }),
      'Rodada enviada para a cozinha')
    setSending(false)
    if (r) onSent()
  }

  const count = linesCount(lines)
  return (
    <Modal open wide onClose={onClose} title={`Lançar na ${label}`}
      footer={picking ? undefined : (
        <Button className="min-h-12 flex-1 text-[15px]" disabled={!count} loading={sending} onClick={send}>
          {count ? `Enviar para a cozinha · ${count} ${count > 1 ? 'itens' : 'item'} · ${money(linesTotal(lines))}` : 'Escolha os itens da rodada'}
        </Button>)}>
      <span className="sr-only" aria-live="polite">{said}</span>
      {picking ? <ProductOptions product={picking} onBack={() => setPicking(null)} onAdd={(l) => { add(l); setPicking(null) }} /> : (
        <>
          {lines.length > 0 && (
            <section aria-label="Itens desta rodada" className="rounded-card border border-line bg-stone-50 p-3">
              <h3 className="mb-2 text-sm font-semibold">Nesta rodada</h3>
              <ul className="space-y-2">
                {lines.map((l) => (
                  <li key={l.key} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm">{l.name}
                      {l.addon_names.length > 0 && <span className="block text-stone-600">+ {l.addon_names.join(', ')}</span>}
                      {l.notes && <span className="block text-warning-800">Obs.: {l.notes}</span>}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {l.quantity === 1
                        ? <button type="button" aria-label={`Tirar ${l.name}`} onClick={() => setLines(setQuantity(lines, l.key, 0))}
                            className="grid size-10 place-items-center rounded-full text-stone-600 hover:bg-stone-200"><Trash2 className="size-4" /></button>
                        : <button type="button" aria-label={`Diminuir ${l.name}`} onClick={() => setLines(setQuantity(lines, l.key, l.quantity - 1))}
                            className="grid size-10 place-items-center rounded-full border border-line-strong bg-white"><Minus className="size-4" /></button>}
                      <span className="tabular w-6 text-center font-semibold">{l.quantity}</span>
                      <button type="button" aria-label={`Aumentar ${l.name}`} disabled={l.quantity >= 99} onClick={() => setLines(setQuantity(lines, l.key, l.quantity + 1))}
                        className="grid size-10 place-items-center rounded-full border border-line-strong bg-white"><Plus className="size-4" /></button>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 border-t border-line pt-3"><Field label="Observação da rodada (opcional)"><Input maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: servir junto, trazer pratos extras" /></Field></div>
            </section>
          )}
          <div ref={listTop} className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-stone-400" aria-hidden />
            <Input type="search" aria-label="Buscar no cardápio" placeholder="Buscar no cardápio" className="pl-9" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          {(cats.length > 1 || hasCombos) && (
            <div role="group" aria-label="Categorias" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {[{ id: 'all', name: 'Tudo' }, ...cats, ...(hasCombos ? [{ id: 'combos', name: 'Combos' }] : [])].map((c) => (
                <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}
                  className={cn('min-h-10 shrink-0 rounded-full border px-3 text-sm font-medium', cat === c.id ? 'border-ink bg-ink text-white' : 'border-line bg-white text-stone-700')}>{c.name}</button>
              ))}
            </div>
          )}
          {!m ? (menu.error ? <Alert tone="danger" title="Não foi possível carregar o cardápio">{menu.error}</Alert> : <SkeletonList rows={4} label="Carregando o cardápio…" />) : (
            <ul className="divide-y divide-stone-100 overflow-hidden rounded-card border border-line" aria-label="Cardápio">
              {cat !== 'combos' && products.map((p) => {
                const n = inTab((l) => l.product_id === p.id)
                const dp = displayPrice(p)
                return (
                  <li key={p.id}>
                    <button type="button" disabled={p.out_of_stock} onClick={() => tapProduct(p)}
                      aria-label={`${p.name}, ${dp.from ? 'a partir de ' : ''}${money(dp.value)}${p.out_of_stock ? (p.sold_out_today ? ', esgotado hoje' : ', esgotado') : ''}${p.addon_groups.length ? ', escolher opções' : ', adicionar'}${n ? `, ${n} na rodada` : ''}`}
                      className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left active:bg-stone-50 disabled:cursor-not-allowed disabled:text-stone-400">
                      <span className="min-w-0"><span className="block font-medium">{p.name}</span>
                        {p.out_of_stock && <span className="text-xs font-medium text-danger-700">{p.sold_out_today ? 'Esgotado hoje' : 'Esgotado'}</span>}
                        {!p.out_of_stock && p.addon_groups.length > 0 && <span className="text-xs text-stone-500">com opções</span>}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {n > 0 && <span className="grid min-w-6 place-items-center rounded-full bg-ink px-1.5 text-xs font-semibold text-white tabular">{n}</span>}
                        <span className="tabular text-sm">{dp.from ? 'a partir de ' : ''}{money(dp.value)}</span>
                        {!p.out_of_stock && <Plus className="size-5 text-stone-500" aria-hidden />}
                      </span>
                    </button>
                  </li>
                )
              })}
              {combos.map((c) => {
                const n = inTab((l) => l.combo_id === c.id)
                return (
                  <li key={c.id}>
                    <button type="button" disabled={!!c.sold_out_today} onClick={() => add({ combo_id: c.id, name: c.name, unit: Number(c.price), quantity: 1, addon_ids: [], addon_names: [], notes: '' })}
                      aria-label={`Combo ${c.name}, ${money(c.price)}${c.sold_out_today ? ', esgotado hoje' : ', adicionar'}${n ? `, ${n} na rodada` : ''}`}
                      className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left active:bg-stone-50 disabled:cursor-not-allowed disabled:text-stone-400">
                      <span className="min-w-0"><span className="block font-medium">{c.name}</span>
                        <span className="text-xs text-stone-500">{c.sold_out_today ? 'Esgotado hoje' : (c.items ?? []).map((i) => `${i.quantity}x ${i.name}`).join(', ') || 'Combo'}</span></span>
                      <span className="flex shrink-0 items-center gap-2">
                        {n > 0 && <span className="grid min-w-6 place-items-center rounded-full bg-ink px-1.5 text-xs font-semibold text-white tabular">{n}</span>}
                        <span className="tabular text-sm">{money(c.price)}</span>
                        {!c.sold_out_today && <Plus className="size-5 text-stone-500" aria-hidden />}
                      </span>
                    </button>
                  </li>
                )
              })}
              {!products.length && !combos.length && <li className="p-4 text-sm text-stone-500">Nenhum item encontrado{term ? ` para "${term}"` : ''}.</li>}
            </ul>
          )}
          <p className="text-xs text-stone-500">Valores calculados pelo servidor a partir do cardápio. A rodada vai direto para a cozinha.</p>
        </>
      )}
    </Modal>
  )
}

function ProductOptions({ product, onBack, onAdd }: { product: SfProduct; onBack: () => void; onAdd: (l: Omit<TabLine, 'key'>) => void }) {
  const [qty, setQty] = useState(1)
  const [chosen, setChosen] = useState<Record<string, string[]>>({})
  const [notes, setNotes] = useState('')
  const all = product.addon_groups.flatMap((g) => g.addons)
  const ids = Object.values(chosen).flat()
  const addonsTotal = all.filter((a) => ids.includes(a.id)).reduce((s, a) => s + a.price, 0)
  const invalid = missingGroup(product.addon_groups, chosen)
  const toggle = (g: SfGroup, id: string) => setChosen((c) => toggleChoice(c, g, id))
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-sm font-medium text-stone-700 hover:bg-stone-100">
        <ArrowLeft className="size-4" aria-hidden />Voltar ao cardápio</button>
      <h3 className="text-lg font-semibold">{product.name}</h3>
      {product.addon_groups.map((g) => (
        <fieldset key={g.id}>
          <legend className="flex w-full justify-between text-sm font-semibold">
            <span>{g.name}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', g.min_select > 0 ? 'bg-ink text-white' : 'bg-stone-100 text-stone-600')}>
              {g.min_select > 0 ? `Obrigatório · ${g.min_select === g.max_select ? `escolha ${g.max_select}` : `${g.min_select} a ${g.max_select}`}` : `Opcional · até ${g.max_select}`}
            </span>
          </legend>
          <div className="mt-2 divide-y divide-stone-100 overflow-hidden rounded-card border border-line">
            {g.addons.map((a) => {
              const priceLabel = optionPrice(product, g, a.price, money)
              const full = !(chosen[g.id]?.includes(a.id)) && g.max_select > 1 && (chosen[g.id]?.length ?? 0) >= g.max_select
              return (
                <label key={a.id} className={cn('flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm has-[:checked]:bg-stone-50 has-[:checked]:font-medium',
                  full && 'cursor-not-allowed text-stone-400')}>
                  <span>{a.name}{priceLabel && <span className="tabular ml-2 text-stone-500">{priceLabel}</span>}</span>
                  <input type={g.max_select === 1 ? 'radio' : 'checkbox'} name={`mesa-${g.id}`} className="size-5 shrink-0 accent-ink" disabled={full}
                    checked={chosen[g.id]?.includes(a.id) ?? false} onChange={() => toggle(g, a.id)} />
                </label>
              )
            })}
          </div>
        </fieldset>
      ))}
      <Field label="Observação do item (opcional)"><Textarea rows={2} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: sem cebola, ponto da carne" /></Field>
      {invalid && <p className="text-sm font-medium text-stone-700">Escolha {invalid.name.toLowerCase()} para adicionar.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Stepper label="Quantidade" value={qty} onChange={setQty} />
        <Button className="min-h-11 flex-1 sm:flex-none" disabled={!!invalid}
          onClick={() => onAdd({ product_id: product.id, name: product.name, unit: product.final_price + addonsTotal, quantity: qty, addon_ids: ids,
            addon_names: all.filter((a) => ids.includes(a.id)).map((a) => a.name), notes })}>
          Adicionar à rodada · {money((product.final_price + addonsTotal) * qty)}</Button>
      </div>
    </div>
  )
}

function CloseBill({ detail, onClose, onClosed }: { detail: SessionDetail; onClose: () => void; onClosed: () => void }) {
  const run = useAction()
  const methods = detail.payment_methods ?? []
  const [method, setMethod] = useState<string>(methods.length === 1 ? methods[0] : '')
  const [saving, setSaving] = useState(false)
  const blocking = blockingRounds(detail)
  const empty = activeRounds(detail).length === 0
  async function close() {
    if (empty && !(await confirmAction({ title: `Liberar ${detail.table?.label ?? 'a mesa'}?`, message: 'A comanda não tem pedidos e será cancelada.', confirmLabel: 'Liberar mesa' }))) return
    setSaving(true)
    const r = await run(() => supabase.rpc('close_table', { p_session: detail.id, p_payment_method: empty ? null : method }),
      empty ? 'Mesa liberada' : 'Conta fechada')
    setSaving(false)
    if (r) onClosed()
  }
  return (
    <Modal open onClose={onClose} title={empty ? `Liberar ${detail.table?.label ?? 'mesa'}` : `Fechar conta · ${detail.table?.label ?? ''}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} disabled={!empty && (!method || blocking.length > 0)} onClick={close}>
        {empty ? 'Liberar mesa' : `Fechar conta · ${money(detail.total)}`}</Button>}>
      {empty ? <p className="text-sm text-stone-600">Esta comanda não tem pedidos. Liberar a mesa cancela a comanda sem gerar cobrança.</p> : (
        <>
          <div className="flex items-baseline justify-between rounded-card bg-stone-50 p-3">
            <span className="text-sm text-stone-600">{activeRounds(detail).length} {activeRounds(detail).length > 1 ? 'rodadas' : 'rodada'}</span>
            <span className="tabular text-2xl font-bold">{money(detail.total)}</span>
          </div>
          {blocking.length > 0 && (
            <Alert tone="warning" title="Ainda há rodadas na cozinha">
              {blocking.length > 1 ? `${blocking.length} rodadas ainda não ficaram prontas` : 'Uma rodada ainda não ficou pronta'}. A conta pode ser fechada quando tudo estiver pronto ou servido.
            </Alert>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Forma de pagamento</legend>
            <div className="grid grid-cols-2 gap-2">
              {methods.map((k) => (
                <button key={k} type="button" aria-pressed={method === k} onClick={() => setMethod(k)}
                  className={cn('min-h-12 rounded-control border px-3 text-sm font-medium', method === k ? 'border-ink bg-ink text-white' : 'border-line bg-white text-stone-700')}>
                  {PAYMENT_METHODS[k] ?? k}</button>
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-stone-500">Rodadas prontas são marcadas como servidas, e cada uma entra no financeiro como paga.</p>
        </>
      )}
    </Modal>
  )
}

function MoveTable({ detail, tables, onClose, onMoved }: { detail: SessionDetail; tables: BoardTable[]; onClose: () => void; onMoved: () => void }) {
  const run = useAction()
  const free = tables.filter((x) => !x.session)
  const [saving, setSaving] = useState<string | null>(null)
  async function move(to: BoardTable) {
    setSaving(to.id)
    const r = await run(() => supabase.rpc('transfer_table', { p_session: detail.id, p_table: to.id }), `Comanda movida para ${to.label}`)
    setSaving(null)
    if (r) onMoved()
  }
  return (
    <Modal open onClose={onClose} title={`Trocar ${detail.table?.label ?? 'mesa'} de lugar`}>
      {!free.length ? <p className="text-sm text-stone-600">Não há mesa livre agora.</p> : (
        <>
          <p className="text-sm text-stone-600">Escolha a mesa livre para onde a comanda vai. As rodadas e o total vão junto.</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {free.map((x) => <Button key={x.id} variant="secondary" className="min-h-12" loading={saving === x.id} disabled={!!saving} onClick={() => move(x)}>{x.label}</Button>)}
          </div>
        </>
      )}
    </Modal>
  )
}

function ManageTables({ onClose }: { onClose: () => void }) {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const list = useData<TableRow[]>(() => supabase.from('dining_tables').select('id, label, sort_order, is_active').eq('tenant_id', tid).order('sort_order').order('label'), [tid])
  const rows = list.data ?? []
  const [label, setLabel] = useState('')
  const [count, setCount] = useState(10)
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const issue = label ? labelIssue(label, rows) : null
  const nextOrder = rows.reduce((m, r) => Math.max(m, r.sort_order), 0) + 1

  async function addOne() {
    const v = label.trim().replace(/\s+/g, ' ')
    if (labelIssue(v, rows)) return
    setSaving(true)
    const r = await run(() => supabase.from('dining_tables').insert({ tenant_id: tid, label: v, sort_order: nextOrder }).select(), `${v} cadastrada`)
    setSaving(false)
    if (r) { setLabel(''); list.reload() }
  }
  async function addMany() {
    const items = quickLabels(count, rows)
    if (!items.length) return
    setSaving(true)
    const r = await run(() => supabase.from('dining_tables').insert(items.map((i) => ({ tenant_id: tid, ...i }))).select(),
      `${items.length} ${items.length > 1 ? 'mesas cadastradas' : 'mesa cadastrada'}`)
    setSaving(false)
    if (r) list.reload()
  }
  async function rename() {
    if (!editing || labelIssue(editing.label, rows, editing.id)) return
    const r = await run(() => supabase.from('dining_tables').update({ label: editing.label.trim().replace(/\s+/g, ' ') }).eq('id', editing.id).select(), 'Nome atualizado')
    if (r) { setEditing(null); list.reload() }
  }
  async function setActive(row: TableRow, active: boolean) {
    const r = await run(() => supabase.from('dining_tables').update({ is_active: active }).eq('id', row.id).select(), active ? `${row.label} reativada` : `${row.label} desativada`)
    if (r) list.reload()
  }

  return (
    <Modal open wide onClose={onClose} title="Gerenciar mesas">
      {!rows.length && !list.loading && (
        <section className="rounded-card border border-line bg-stone-50 p-3">
          <h3 className="text-sm font-semibold">Cadastro rápido</h3>
          <p className="mb-2 text-sm text-stone-600">Cria as mesas numeradas ("Mesa 1", "Mesa 2"…). Depois você pode renomear cada uma.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Stepper label="Quantidade de mesas" value={count} onChange={setCount} max={100} />
            <Button loading={saving} onClick={addMany}>Criar {count} {count > 1 ? 'mesas' : 'mesa'}</Button>
          </div>
        </section>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); addOne() }}>
        <div className="min-w-48 flex-1"><Field label="Nova mesa" error={issue ?? undefined}>
          <Input value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: Mesa 12, Varanda 2, Balcão" /></Field></div>
        <Button type="submit" className="min-h-11" loading={saving} disabled={!label.trim() || !!issue}>Adicionar</Button>
      </form>
      {list.loading && !list.data ? <SkeletonList rows={3} label="Carregando as mesas…" /> : rows.length > 0 && (
        <ul className="divide-y divide-stone-100 rounded-card border border-line" aria-label="Mesas cadastradas">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              {editing?.id === r.id ? (
                <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename() }}>
                  <Input aria-label={`Novo nome para ${r.label}`} autoFocus maxLength={40} value={editing.label} onChange={(e) => setEditing({ id: r.id, label: e.target.value })} />
                  <Button type="submit" disabled={!!labelIssue(editing.label, rows, r.id)}>Salvar</Button>
                  <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                </form>
              ) : (
                <>
                  <span className={cn('font-medium', !r.is_active && 'text-stone-400')}>{r.label}{!r.is_active && <span className="ml-2 text-xs font-normal">(desativada)</span>}</span>
                  <span className="flex gap-1">
                    <Button variant="ghost" onClick={() => setEditing({ id: r.id, label: r.label })} aria-label={`Renomear ${r.label}`}>Renomear</Button>
                    <Button variant="ghost" onClick={() => setActive(r, !r.is_active)} aria-label={`${r.is_active ? 'Desativar' : 'Reativar'} ${r.label}`}>{r.is_active ? 'Desativar' : 'Reativar'}</Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-stone-500">Mesas desativadas somem do quadro e não abrem comanda; o histórico é preservado.</p>
    </Modal>
  )
}
