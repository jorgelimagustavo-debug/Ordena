import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRightLeft, BellRing, CalendarClock, Check, ClipboardList, HandCoins, History, Minus, Pencil, Plus, Printer, Receipt, Search, Settings2, Trash2, UserRound, Users, UtensilsCrossed } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money, ORDER_STATUS, paymentLabel } from '@/lib/format'
import { displayPrice, matches, missingGroup, optionPrice, toggleChoice, type SfGroup, type SfProduct } from '@/lib/storefront'
import { activeRounds, addLine, boardStats, eventText, historyRange, historyTotals, labelIssue, linesCount, linesTotal, matchBoard,
  openedFor, phoneIssue, quickLabels, roundPayload, sessionStatus, setQuantity, splitBoard, tabNumberIssue, tableState, tableStatus, tableSummary,
  SESSION_STATUS, TABLE_STATUS, type BoardTable, type HistoryPeriod, type HistoryRow, type ManualStatus, type SessionDetail, type TabLine } from '@/lib/tables'
import { Alert, Badge, Button, cn, Empty, Field, Input, Menu, Modal, PageHeader, SegmentedControl, Select, SkeletonList, Stat, Textarea, confirmAction } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { upcomingByTable, type Reservation, type ReservationDay } from '@/lib/reservations'
import { ReservationsView } from './Reservations'
import type { Bill } from '@/lib/tableBill'
import { BillDialog, BillSummary, PaperPicker, ServiceFeeSettings, useBill, useBillPrinter } from './TableBill'
import { CorrectItems, MoveItems, Stepper, TransferSession } from './TableTransfer'
import { AutoKitchenPrint, KitchenPrintBar, useAutoKitchenPrint, useKitchenPrinter, useRoundStates } from './KitchenPrint'
import { printedText, servedText } from '@/lib/kitchenTicket'
import { preparePrintFrame } from '@/lib/printing'

interface MenuCombo { id: string; name: string; price: number; sold_out_today?: boolean; items: { name: string; quantity: number }[] | null }
interface TableMenu { categories: { id: string; name: string }[]; products: SfProduct[]; combos: MenuCombo[] }
interface TableRow { id: string; label: string; sort_order: number; is_active: boolean; capacity: number | null; sector_id: string | null }
interface Sector { id: string; name: string; sort_order: number; is_active: boolean }
interface StaffMember { id: string; name: string; role: string; base_role: string; me: boolean }

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const dayTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const clockNow = () => Date.now()
const STATE_CARD = { free: 'border-line bg-white', open: 'border-brand-300 bg-brand-50/40', ready: 'border-success-400 bg-success-50' }
const FREE_CARD: Record<string, string> = { reserved: 'border-info-300 bg-info-50/60', cleaning: 'border-warning-300 bg-warning-50/60' }
type View = 'overview' | 'tabs' | 'tables' | 'reservations' | 'history'
const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Visão geral' }, { id: 'tabs', label: 'Comandas' }, { id: 'tables', label: 'Mesas' }, { id: 'reservations', label: 'Reservas' },
  { id: 'history', label: 'Histórico' },
]

export default function Tables() {
  return <FeatureGate feature="order_management" permission="tables.view"><TablesInner /></FeatureGate>
}

function TablesInner() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const canLaunch = t.can('tables.create')
  const canManage = t.can('tables.manage')
  const board = useData<BoardTable[]>(() => supabase.rpc('table_board', { p_tenant: tid }), [tid])
  const staff = useData<StaffMember[]>(() => canLaunch ? supabase.rpc('service_staff', { p_tenant: tid }) : Promise.resolve({ data: [], error: null }), [tid, canLaunch])
  const sectors = useData<Sector[]>(() => supabase.from('dining_sectors').select('id, name, sort_order, is_active').eq('tenant_id', tid).order('sort_order').order('name'), [tid])
  const [now, setNow] = useState(clockNow)
  const [view, setView] = useState<View>('overview')
  const [openFor, setOpenFor] = useState<BoardTable | null>(null)
  const [creating, setCreating] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const [feeSettings, setFeeSettings] = useState(false)
  const reloadBoard = board.reload

  // Atualização ao vivo: comandas (abrir/fechar/transferir/pedir conta), status manual das mesas e das rodadas.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => { reloadBoard(); setTick((n) => n + 1) }
    const ch = supabase.channel(`mesas-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_sessions', filter: `tenant_id=eq.${tid}` }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dining_tables', filter: `tenant_id=eq.${tid}` }, bump)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_status_history', filter: `tenant_id=eq.${tid}` }, bump)
      .subscribe()
    const poll = setInterval(bump, 20000)
    const clock = setInterval(() => setNow(clockNow()), 30000)
    return () => { supabase.removeChannel(ch); clearInterval(poll); clearInterval(clock) }
  }, [tid, reloadBoard])

  const items = useMemo(() => board.data ?? [], [board.data])
  const { tables, tabs } = useMemo(() => splitBoard(items), [items])
  const stats = boardStats(items)
  // Reservas de hoje: aviso "Reserva 20:00" nas mesas com reserva confirmada nas próximas 2 horas.
  const resToday = useData<ReservationDay>(() => supabase.rpc('reservations_day', { p_tenant: tid }), [tid, tick])
  const upcoming = useMemo(() => upcomingByTable(resToday.data?.reservations ?? [], now), [resToday.data, now])
  const seatTables = useMemo(() => tables.filter((x) => x.is_active !== false).map((x) => ({ id: x.id, label: x.label, busy: !!x.session })), [tables])

  function choose(item: BoardTable) {
    if (item.session) { setSessionId(item.session.id); return }
    if (canLaunch) setOpenFor(item)
  }
  const opened = (id: string) => { setOpenFor(null); setCreating(false); reloadBoard(); setSessionId(id) }
  const subtitle = tables.length || tabs.length
    ? `${stats.tabs} ${stats.tabs === 1 ? 'comanda aberta' : 'comandas abertas'} · ${stats.occupied} de ${stats.tables} mesas ocupadas${stats.ready ? ` · ${stats.ready} ${stats.ready > 1 ? 'rodadas prontas' : 'rodada pronta'} para servir` : ''}`
    : 'Comandas, mesas e atendimento no salão'

  const loading = board.loading && !board.data
  const failed = board.error && !board.data
  return (
    <div>
      <PageHeader title="Comandas e mesas" subtitle={subtitle}
        actions={<>
          {canManage && <Button variant="secondary" onClick={() => setFeeSettings(true)}><Receipt className="size-4" aria-hidden />Taxa de serviço</Button>}
          {canManage && <Button variant="secondary" onClick={() => setManaging(true)}><Settings2 className="size-4" aria-hidden />Gerenciar mesas</Button>}
          {canLaunch && <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />Nova comanda</Button>}
        </>} />
      <ViewTabs value={view} onChange={setView} counts={{ tabs: stats.tabs }} />
      <div role="tabpanel" id={`painel-${view}`} aria-labelledby={`aba-${view}`} className="mt-4">
        {view === 'history' ? <HistoryView staff={staff.data ?? []} tick={tick} onOpen={setSessionId} />
          : view === 'reservations' ? <ReservationsView tick={tick} now={now} canLaunch={canLaunch} tables={seatTables}
              onSeated={(sid) => { reloadBoard(); resToday.reload(); setSessionId(sid) }} />
          : loading ? <SkeletonList rows={3} label="Carregando o atendimento…" />
          : failed ? <Empty title="Não foi possível carregar as mesas" action={<Button variant="secondary" onClick={reloadBoard}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
          : view === 'overview' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Comandas abertas" value={stats.tabs} />
                <Stat label="Mesas ocupadas" value={`${stats.occupied}/${stats.tables}`} />
                <Stat label="Aguardando pagamento" value={stats.awaiting} />
                <Stat label="Em aberto" value={money(stats.open_total)} hint="Soma das comandas e mesas abertas" />
              </div>
              <section aria-labelledby="sec-comandas">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 id="sec-comandas" className="text-base font-semibold">Comandas abertas</h2>
                  {tabs.length > 0 && <Button variant="ghost" onClick={() => setView('tabs')}>Ver todas</Button>}
                </div>
                {tabs.length ? <BoardGrid label="Comandas abertas" items={tabs} now={now} canLaunch={canLaunch} onChoose={choose} />
                  : <p className="rounded-card border border-dashed border-line p-4 text-sm text-stone-600">Nenhuma comanda aberta.{canLaunch && ' Use "Nova comanda" para abrir uma comanda numerada ou uma mesa.'}</p>}
              </section>
              <section aria-labelledby="sec-mesas">
                <h2 id="sec-mesas" className="mb-2 text-base font-semibold">Mesas do salão</h2>
                <TablesBlock tables={tables} now={now} canLaunch={canLaunch} canManage={canManage} upcoming={upcoming} onChoose={choose} onManage={() => setManaging(true)} />
              </section>
            </div>
          ) : view === 'tabs' ? <TabsView tabs={tabs} now={now} canLaunch={canLaunch} onChoose={choose} onNew={() => setCreating(true)} />
          : <TablesView tables={tables} sectors={sectors.data ?? []} now={now} canLaunch={canLaunch} canManage={canManage} upcoming={upcoming} onChoose={choose} onManage={() => setManaging(true)} />}
      </div>

      {creating && <NewService tables={tables} staff={staff.data ?? []} onClose={() => setCreating(false)} onOpened={opened} />}
      {openFor && <OpenTable table={openFor} staff={staff.data ?? []} onClose={() => setOpenFor(null)} onOpened={opened} onStatus={() => { setOpenFor(null); reloadBoard() }} />}
      {sessionId && <SessionPanel id={sessionId} tick={tick} tables={items} staff={staff.data ?? []} onClose={() => setSessionId(null)} onChanged={reloadBoard} />}
      {feeSettings && <ServiceFeeSettings onClose={() => setFeeSettings(false)} />}
      {managing && <ManageTables sectors={sectors.data ?? []} onSectors={sectors.reload} onClose={() => { setManaging(false); reloadBoard() }} />}
      {!canLaunch && !canManage && tables.length > 0 && <p className="mt-4 text-sm text-stone-500">Seu perfil pode acompanhar as mesas, mas não abrir comandas.</p>}
      <span className="sr-only" aria-live="polite">{stats.ready ? `${stats.ready} rodada(s) pronta(s) para servir` : ''}</span>
    </div>
  )
}

/** Abas da tela (setas ←/→ trocam a aba, como em um tablist). */
function ViewTabs({ value, onChange, counts }: { value: View; onChange: (v: View) => void; counts: { tabs: number } }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  const onKey = (e: KeyboardEvent) => {
    const i = VIEWS.findIndex((v) => v.id === value)
    const next = e.key === 'ArrowRight' ? VIEWS[(i + 1) % VIEWS.length] : e.key === 'ArrowLeft' ? VIEWS[(i - 1 + VIEWS.length) % VIEWS.length] : null
    if (next) { e.preventDefault(); onChange(next.id); refs.current[next.id]?.focus() }
  }
  return (
    <div role="tablist" aria-label="Atendimento" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {VIEWS.map((v) => (
        <button key={v.id} ref={(el) => { refs.current[v.id] = el }} id={`aba-${v.id}`} type="button" role="tab" aria-selected={value === v.id}
          aria-controls={`painel-${v.id}`} tabIndex={value === v.id ? 0 : -1} onClick={() => onChange(v.id)} onKeyDown={onKey}
          className={cn('-mb-px min-h-11 shrink-0 border-b-2 px-3 text-sm font-medium transition-colors',
            value === v.id ? 'border-ink text-ink' : 'border-transparent text-stone-600 hover:text-ink')}>
          {v.label}{v.id === 'tabs' && counts.tabs > 0 && <span className="tabular ml-1.5 rounded-full bg-stone-100 px-1.5 text-xs text-stone-700">{counts.tabs}</span>}
        </button>
      ))}
    </div>
  )
}

function BoardGrid({ label, items, now, canLaunch, upcoming, onChoose }:
  { label: string; items: BoardTable[]; now: number; canLaunch: boolean; upcoming?: Map<string, Reservation>; onChoose: (t: BoardTable) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label={label}>
      {items.map((x) => <li key={x.id}><BoardCard item={x} now={now} canLaunch={canLaunch} next={upcoming?.get(x.id)} onChoose={onChoose} /></li>)}
    </ul>
  )
}

function BoardCard({ item: x, now, canLaunch, next, onChoose }: { item: BoardTable; now: number; canLaunch: boolean; next?: Reservation; onChoose: (t: BoardTable) => void }) {
  const s = x.session
  const st = tableState(x)
  const status = tableStatus(x)
  const clickable = !!s || canLaunch
  return (
    <button type="button" disabled={!clickable} onClick={() => onChoose(x)} aria-label={tableSummary(x, money, now) + (next ? `, reserva às ${next.time} para ${next.customer_name}` : '')}
      className={cn('flex min-h-28 w-full flex-col items-start gap-1 rounded-card border-2 p-3 text-left transition-colors active:scale-[.99] disabled:cursor-default',
        !s && FREE_CARD[x.manual_status ?? ''] ? FREE_CARD[x.manual_status!] : STATE_CARD[st], s?.payment_requested_at && 'border-warning-400 bg-warning-50',
        clickable && 'hover:border-ink/40')}>
      <span className="text-lg font-bold leading-tight text-ink">{x.label}</span>
      {(x.name || x.sector_name || x.capacity) && !s && (
        <span className="text-xs text-stone-500">{[x.name, x.sector_name, x.capacity ? `${x.capacity} lugares` : null].filter(Boolean).join(' · ')}</span>)}
      {!s ? <span className="text-sm text-stone-500">{TABLE_STATUS[status]}</span> : (
        <>
          {s.customer_name && <span className="line-clamp-1 text-sm font-medium text-stone-800">{s.customer_name}</span>}
          <span className="text-sm text-stone-600">{openedFor(s.opened_at, now)}{s.guests ? ` · ${s.guests} ${s.guests > 1 ? 'pessoas' : 'pessoa'}` : ''}</span>
          <span className="tabular text-base font-semibold text-ink">{money(s.total)}</span>
          {s.payment_requested_at ? <Badge tone="amber"><HandCoins className="size-3.5" aria-hidden />Aguardando pagamento</Badge>
            : s.ready > 0 ? <Badge tone="green"><BellRing className="size-3.5" aria-hidden />{s.ready > 1 ? `${s.ready} prontas` : 'Pronta'} para servir</Badge>
            : s.pending > 0 ? <Badge tone="amber">{s.pending > 1 ? `${s.pending} na cozinha` : 'Na cozinha'}</Badge>
            : <Badge>{s.rounds ? `${s.rounds} ${s.rounds > 1 ? 'rodadas' : 'rodada'}` : 'Sem pedidos'}</Badge>}
          {s.responsible_name && <span className="text-xs text-stone-500"><UserRound className="mr-0.5 inline size-3" aria-hidden />{s.responsible_name}</span>}
        </>
      )}
      {next && <Badge tone="blue"><CalendarClock className="size-3.5" aria-hidden />Reserva {next.time} · {next.customer_name.split(' ')[0]}</Badge>}
    </button>
  )
}

function TablesBlock({ tables, now, canLaunch, canManage, upcoming, onChoose, onManage }:
  { tables: BoardTable[]; now: number; canLaunch: boolean; canManage: boolean; upcoming?: Map<string, Reservation>; onChoose: (t: BoardTable) => void; onManage: () => void }) {
  if (!tables.length) return (
    <Empty icon={UtensilsCrossed} title="Nenhuma mesa cadastrada" action={canManage ? <Button onClick={onManage}>Cadastrar mesas</Button> : undefined}>
      {canManage ? 'Cadastre as mesas do salão para abrir atendimentos e lançar rodadas pelo celular. Comandas numeradas funcionam mesmo sem mesas.'
        : 'Peça ao gerente ou proprietário para cadastrar as mesas do salão.'}
    </Empty>
  )
  return <BoardGrid label="Mesas do salão" items={tables} now={now} canLaunch={canLaunch} upcoming={upcoming} onChoose={onChoose} />
}

function TabsView({ tabs, now, canLaunch, onChoose, onNew }: { tabs: BoardTable[]; now: number; canLaunch: boolean; onChoose: (t: BoardTable) => void; onNew: () => void }) {
  const [term, setTerm] = useState('')
  const shown = tabs.filter((x) => matchBoard(x, term))
  if (!tabs.length) return (
    <Empty icon={ClipboardList} title="Nenhuma comanda aberta" action={canLaunch ? <Button onClick={onNew}>Nova comanda</Button> : undefined}>
      Comandas numeradas acompanham o cliente pelo salão, no balcão ou no bar, e o número é reaproveitado depois do fechamento.
    </Empty>
  )
  return (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-stone-400" aria-hidden />
        <Input type="search" aria-label="Buscar comanda" placeholder="Número, cliente ou responsável" className="pl-9" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {shown.length ? <BoardGrid label="Comandas abertas" items={shown} now={now} canLaunch={canLaunch} onChoose={onChoose} />
        : <p className="text-sm text-stone-500">Nenhuma comanda encontrada para "{term}".</p>}
    </div>
  )
}

function TablesView({ tables, sectors, now, canLaunch, canManage, upcoming, onChoose, onManage }:
  { tables: BoardTable[]; sectors: Sector[]; now: number; canLaunch: boolean; canManage: boolean; upcoming?: Map<string, Reservation>; onChoose: (t: BoardTable) => void; onManage: () => void }) {
  const [sector, setSector] = useState('all')
  const [status, setStatus] = useState('all')
  const used = sectors.filter((s) => tables.some((x) => x.sector_id === s.id))
  const shown = tables.filter((x) => (sector === 'all' || (sector === 'none' ? !x.sector_id : x.sector_id === sector))
    && (status === 'all' || tableStatus(x) === status))
  return (
    <div className="space-y-3">
      {tables.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          {used.length > 0 && (
            <SegmentedControl className="max-w-full overflow-x-auto" label="Setor" value={sector} onChange={setSector}
              options={[{ value: 'all', label: 'Todos' }, ...used.map((s) => ({ value: s.id, label: s.name })),
                ...(tables.some((x) => !x.sector_id) ? [{ value: 'none', label: 'Sem setor' }] : [])]} />
          )}
          <div className="w-52"><Field label="Situação">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">Todas</option>
              {(Object.keys(TABLE_STATUS) as (keyof typeof TABLE_STATUS)[]).map((k) => <option key={k} value={k}>{TABLE_STATUS[k]}</option>)}
            </Select></Field></div>
        </div>
      )}
      {tables.length > 0 && !shown.length ? <p className="text-sm text-stone-500">Nenhuma mesa nesta situação.</p>
        : <TablesBlock tables={shown} now={now} canLaunch={canLaunch} canManage={canManage} upcoming={upcoming} onChoose={onChoose} onManage={onManage} />}
    </div>
  )
}

// ---- Abertura: dados do cliente, pessoas, responsável e observações --------------------------------

interface ServiceForm { name: string; phone: string; withGuests: boolean; guests: number; responsible: string; notes: string }
const emptyForm = (): ServiceForm => ({ name: '', phone: '', withGuests: false, guests: 2, responsible: '', notes: '' })
const formArgs = (f: ServiceForm) => ({ p_guests: f.withGuests ? f.guests : null, p_customer_name: f.name.trim() || null,
  p_customer_phone: f.phone.trim() || null, p_responsible: f.responsible || null, p_notes: f.notes.trim() || null })

function ServiceFields({ form, set, staff, guestsLabel = 'Pessoas na mesa' }:
  { form: ServiceForm; set: (f: ServiceForm) => void; staff: StaffMember[]; guestsLabel?: string }) {
  const t = useTenant()
  const canManage = t.can('tables.manage')
  const phoneErr = phoneIssue(form.phone)
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do cliente (opcional)"><Input maxLength={120} value={form.name} onChange={(e) => set({ ...form, name: e.target.value })} placeholder="Ex.: João" /></Field>
        <Field label="Telefone (opcional)" error={phoneErr ?? undefined} hint="Liga ao cliente já cadastrado; não cria cadastro.">
          <Input inputMode="tel" maxLength={20} value={form.phone} onChange={(e) => set({ ...form, phone: e.target.value })} placeholder="(41) 99999-0000" /></Field>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" className="size-5 accent-ink" checked={form.withGuests} onChange={(e) => set({ ...form, withGuests: e.target.checked })} />
        Informar quantas pessoas
      </label>
      {form.withGuests && <Stepper label={guestsLabel} value={form.guests} onChange={(g) => set({ ...form, guests: g })} />}
      {canManage && staff.length > 1 ? (
        <Field label="Responsável">
          <Select value={form.responsible} onChange={(e) => set({ ...form, responsible: e.target.value })}>
            <option value="">Eu mesmo</option>
            {staff.filter((m) => !m.me).map((m) => <option key={m.id} value={m.id}>{m.name} · {m.role}</option>)}
          </Select></Field>
      ) : <p className="text-sm text-stone-600">Responsável: você.</p>}
      <Field label="Observações (opcional)"><Textarea rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ ...form, notes: e.target.value })} placeholder="Ex.: aniversário, cadeira para criança" /></Field>
    </>
  )
}

function OpenTable({ table, staff, onClose, onOpened, onStatus }:
  { table: BoardTable; staff: StaffMember[]; onClose: () => void; onOpened: (sessionId: string) => void; onStatus: () => void }) {
  const t = useTenant()
  const run = useAction()
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  async function open() {
    setSaving(true)
    const r = await run(() => supabase.rpc('open_service', { p_tenant: t.tenant.tenant_id, p_table: table.id, ...formArgs(form) }))
    setSaving(false)
    if (r) onOpened((r as { session_id: string }).session_id)
  }
  async function mark(status: ManualStatus) {
    const r = await run(() => supabase.rpc('set_table_status', { p_table: table.id, p_status: status }),
      status === 'reserved' ? `${table.label} reservada` : status === 'cleaning' ? `${table.label} aguardando limpeza` : `${table.label} livre`)
    if (r) onStatus()
  }
  const cur = table.manual_status ?? 'available'
  return (
    <Modal open onClose={onClose} title={`Abrir ${table.label}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} disabled={!!phoneIssue(form.phone)} onClick={open}>Abrir mesa</Button>}>
      <p className="text-sm text-stone-600">A comanda fica aberta até o fechamento da conta. Cada rodada lançada vai direto para a cozinha.</p>
      {cur !== 'available' && <Alert tone={cur === 'reserved' ? 'info' : 'warning'} title={TABLE_STATUS[cur === 'reserved' ? 'reserved' : 'cleaning']}>Abrir a mesa tira esse aviso.</Alert>}
      <ServiceFields form={form} set={setForm} staff={staff} />
      <div className="flex flex-wrap gap-2 border-t border-line pt-3" role="group" aria-label="Status da mesa">
        {cur !== 'reserved' && <Button variant="secondary" onClick={() => mark('reserved')}>Marcar reservada</Button>}
        {cur !== 'cleaning' && <Button variant="secondary" onClick={() => mark('cleaning')}>Aguardando limpeza</Button>}
        {cur !== 'available' && <Button variant="secondary" onClick={() => mark('available')}>Marcar livre</Button>}
      </div>
    </Modal>
  )
}

/** "Nova comanda": comanda numerada (cartão) ou atendimento numa mesa livre. */
function NewService({ tables, staff, onClose, onOpened }: { tables: BoardTable[]; staff: StaffMember[]; onClose: () => void; onOpened: (id: string) => void }) {
  const t = useTenant()
  const run = useAction()
  const free = tables.filter((x) => !x.session && x.is_active !== false)
  const [kind, setKind] = useState<'tab' | 'table'>('tab')
  const [number, setNumber] = useState('')
  const [tableId, setTableId] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const numErr = kind === 'tab' ? tabNumberIssue(number) : null
  const blocked = !!phoneIssue(form.phone) || !!numErr || (kind === 'table' && !tableId)
  async function open() {
    setSaving(true)
    const r = kind === 'tab'
      ? await run(() => supabase.rpc('open_tab', { p_tenant: t.tenant.tenant_id, p_number: number.trim() ? Number(number) : null, ...formArgs(form) }), 'Comanda aberta')
      : await run(() => supabase.rpc('open_service', { p_tenant: t.tenant.tenant_id, p_table: tableId, ...formArgs(form) }), 'Mesa aberta')
    setSaving(false)
    if (r) onOpened((r as { session_id: string }).session_id)
  }
  return (
    <Modal open onClose={onClose} title="Nova comanda"
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} disabled={blocked} onClick={open}>{kind === 'tab' ? 'Abrir comanda' : 'Abrir mesa'}</Button>}>
      <SegmentedControl label="Tipo de atendimento" value={kind} onChange={setKind}
        options={[{ value: 'tab', label: 'Comanda' }, { value: 'table', label: 'Mesa' }]} />
      {kind === 'tab' ? (
        <Field label="Número da comanda" error={numErr ?? undefined} hint="Deixe vazio para usar o próximo número livre.">
          <Input inputMode="numeric" maxLength={4} value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Automático" /></Field>
      ) : free.length ? (
        <Field label="Mesa">
          <Select value={tableId} onChange={(e) => setTableId(e.target.value)}>
            <option value="">Escolha uma mesa livre</option>
            {free.map((x) => <option key={x.id} value={x.id}>{x.label}{x.manual_status && x.manual_status !== 'available' ? ` (${TABLE_STATUS[tableStatus(x)].toLowerCase()})` : ''}</option>)}
          </Select></Field>
      ) : <Alert tone="info" title="Nenhuma mesa livre">Cadastre mesas em "Gerenciar mesas" ou use uma comanda numerada.</Alert>}
      <ServiceFields form={form} set={setForm} staff={staff} guestsLabel="Pessoas" />
    </Modal>
  )
}

// ---- Comanda aberta ---------------------------------------------------------------------------------

function SessionPanel({ id, tick, tables, staff, onClose, onChanged }:
  { id: string; tick: number; tables: BoardTable[]; staff: StaffMember[]; onClose: () => void; onChanged: () => void }) {
  const t = useTenant()
  const run = useAction()
  const detail = useData<SessionDetail>(() => supabase.rpc('table_session_detail', { p_session: id }), [id])
  const reload = detail.reload
  useEffect(() => { if (tick) reload() }, [tick, reload])
  const [composing, setComposing] = useState(false)
  const [closing, setClosing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [movingItems, setMovingItems] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const [editing, setEditing] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [serving, setServing] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const d = detail.data
  const canLaunch = t.can('tables.create')
  const canManage = t.can('tables.manage')
  const canServe = canLaunch || t.can('orders.edit')
  const open = d?.status === 'open'
  const refresh = () => { reload(); onChanged() }
  const st = d ? sessionStatus(d) : null
  const hasRounds = !!d && activeRounds(d).length > 0
  const bill = useBill(id, [d])
  const states = useRoundStates(id, [d])
  const stateOf = (orderId: string) => states.data?.find((x) => x.order_id === orderId)
  const printer = useKitchenPrinter()
  const [reprinting, setReprinting] = useState<string | null>(null)
  async function reprint(orderId: string) {
    const frame = preparePrintFrame()
    setReprinting(orderId)
    await printer.send(id, [orderId], frame)
    setReprinting(null); refresh()
  }
  const adjusted = !!bill.data && Math.round(bill.data.total * 100) !== Math.round((d?.total ?? 0) * 100)

  async function serve(orderId: string) {
    setServing(orderId)
    await run(() => supabase.rpc('serve_table_round', { p_order: orderId }), 'Rodada entregue ao cliente')
    setServing(null); refresh()
  }
  async function askBill(cancel: boolean) {
    setAsking(true)
    await run(() => supabase.rpc('request_bill', { p_session: id, p_cancel: cancel }), cancel ? 'Pedido de conta desfeito' : 'Conta pedida')
    setAsking(false); refresh()
  }

  const title = d?.table ? `${d.table.label}` : 'Comanda'
  const more = [
    ...(canLaunch ? [{ label: 'Editar dados', icon: Pencil, onSelect: () => setEditing(true) }] : []),
    ...(canManage ? [{ label: 'Trocar responsável', icon: UserRound, onSelect: () => setAssigning(true) }] : []),
    ...(canManage && hasRounds ? [{ label: 'Mover itens', icon: ArrowRightLeft, onSelect: () => setMovingItems(true) },
      { label: 'Corrigir itens', icon: Pencil, onSelect: () => setCorrecting(true) }] : []),
    ...(canLaunch && d?.payment_requested_at ? [{ label: 'Desfazer pedido de conta', icon: HandCoins, onSelect: () => askBill(true) }] : []),
  ]
  return (
    <Modal open wide onClose={onClose} title={title}
      footer={open && (canLaunch || canManage) ? <>
        {more.length > 0 && <Menu label="Mais ações" items={more} />}
        {canManage && <Button variant="secondary" className="min-h-11" onClick={() => setMoving(true)}><ArrowRightLeft className="size-4" aria-hidden />Trocar de mesa</Button>}
        {canLaunch && !canManage && hasRounds && !d?.payment_requested_at && (
          <Button variant="secondary" className="min-h-11" loading={asking} onClick={() => askBill(false)}><HandCoins className="size-4" aria-hidden />Pedir a conta</Button>)}
        {canManage && <Button variant="secondary" className="min-h-11" onClick={() => setClosing(true)}><Receipt className="size-4" aria-hidden />Fechar conta</Button>}
        {canLaunch && <Button className="min-h-11 flex-1 sm:flex-none" onClick={() => setComposing(true)}><Plus className="size-4" aria-hidden />Lançar itens</Button>}
      </> : undefined}>
      {!d ? (detail.error ? <Alert tone="danger" title="Não foi possível abrir a comanda">{detail.error}</Alert> : <SkeletonList rows={2} label="Carregando a comanda…" />) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-0.5 text-sm text-stone-600">
              <p className="flex flex-wrap items-center gap-2">
                {st && <Badge tone={SESSION_STATUS[st].tone}>{SESSION_STATUS[st].label}</Badge>}
                <span>Aberta às {hhmm(d.opened_at)}{d.guests ? <> · <Users className="inline size-4" aria-hidden /> {d.guests} {d.guests > 1 ? 'pessoas' : 'pessoa'}</> : null}</span>
              </p>
              {d.customer_name && <p><span className="font-medium text-ink">{d.customer_name}</span>{d.customer_phone ? ` · ${d.customer_phone.replace(/^55/, '')}` : ''}{d.customer_linked ? ' · cliente cadastrado' : ''}</p>}
              {d.responsible?.name && <p>Responsável: <span className="font-medium text-ink">{d.responsible.name}</span></p>}
              {d.notes && <p className="text-warning-800">Obs.: {d.notes}</p>}
              {!open && <p className="font-medium text-ink">{d.status === 'closed' ? `Conta fechada${d.payment_method ? ` · ${paymentLabel(d.payment_method)}` : ''}` : 'Comanda cancelada'}</p>}
            </div>
            <p className="text-right"><span className="block text-xs text-stone-500">{adjusted ? 'Consumo' : 'Total da comanda'}</span>
              <span className="tabular text-2xl font-bold text-ink" data-testid="total-mesa">{money(d.total)}</span></p>
          </div>
          {hasRounds && bill.data && <SessionBill sessionId={id} bill={bill.data} open={open} />}
          {open && d.payment_requested_at && (
            <Alert tone="warning" title="Conta pedida">{canManage ? 'O cliente pediu a conta: confira os itens e use "Fechar conta".' : `Pedida às ${hhmm(d.payment_requested_at)}. O caixa ou o gerente fecha a conta.`}</Alert>)}
          {open && canLaunch && <KitchenPrintBar sessionId={id} states={states.data} onPrinted={refresh} />}
          {!d.rounds.length ? <Empty icon={UtensilsCrossed} title="Nenhuma rodada ainda">{canLaunch && open ? 'Toque em "Lançar itens" para enviar o primeiro pedido para a cozinha.' : 'Ainda não há pedidos nesta comanda.'}</Empty> : (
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
                  {(() => {
                    const s = stateOf(r.id)
                    const pr = r.status === 'cancelled' ? null : printedText(s, hhmm)
                    const sv = servedText(s, hhmm)
                    return (pr || sv) ? (
                      <p className="mt-2 space-y-0.5 text-xs text-stone-600" data-testid="situacao-rodada">
                        {sv && <span className="block font-medium text-success-800">{sv}</span>}
                        {pr && <span className={cn('block', s?.kitchen_pending && 'font-medium text-warning-800')}>{pr}</span>}
                      </p>) : null
                  })()}
                  {open && (r.status === 'ready' && canServe || canLaunch && r.status !== 'cancelled') && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {r.status === 'ready' && canServe && (
                        <Button variant="secondary" className="min-h-11 flex-1 sm:flex-none" loading={serving === r.id} onClick={() => serve(r.id)}>
                          <Check className="size-4" aria-hidden />Entregue ao cliente</Button>)}
                      {canLaunch && r.status !== 'cancelled' && (
                        <Button variant="ghost" className="min-h-11" loading={reprinting === r.id} onClick={() => reprint(r.id)}
                          aria-label={`${stateOf(r.id)?.printed_at || stateOf(r.id)?.print_kind ? 'Reimprimir' : 'Imprimir'} rodada ${i + 1} para a cozinha`}>
                          <Printer className="size-4" aria-hidden />{stateOf(r.id)?.printed_at || stateOf(r.id)?.print_kind ? 'Reimprimir' : 'Imprimir'}</Button>)}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {(d.events?.length ?? 0) > 0 && (
            <details className="rounded-card border border-line p-3 text-sm">
              <summary className="flex min-h-8 cursor-pointer items-center gap-2 font-medium"><History className="size-4" aria-hidden />Histórico da comanda</summary>
              <ol className="mt-2 space-y-1" aria-label="Histórico da comanda">
                {d.events!.map((e, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 text-stone-700">
                    <span>{eventText(e, money)}{e.by ? <span className="text-stone-500"> · {e.by}</span> : null}</span>
                    <span className="tabular text-stone-500">{hhmm(e.at)}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {open && !canLaunch && !canManage && <p className="text-sm text-stone-500">Seu perfil só acompanha a mesa.</p>}
        </>
      )}
      {composing && d?.table && <RoundComposer sessionId={id} label={d.table.label} onClose={() => setComposing(false)} onSent={() => { setComposing(false); refresh() }} />}
      {closing && d && <BillDialog sessionId={id} title={`Fechar conta · ${d.table?.label ?? ''}`} onClose={() => setClosing(false)} onChanged={refresh} onClosed={() => { setClosing(false); refresh(); onClose() }} />}
      {moving && d && <TransferSession detail={d} tables={tables} onClose={() => setMoving(false)} onMoved={() => { setMoving(false); refresh() }} />}
      {movingItems && d && <MoveItems sessionId={id} label={title} tables={tables} currentTableId={d.table?.id} onClose={() => setMovingItems(false)} onMoved={() => { setMovingItems(false); refresh() }} />}
      {correcting && d && <CorrectItems sessionId={id} label={title} onClose={() => setCorrecting(false)} onChanged={refresh} />}
      {editing && d && <EditSession detail={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh() }} />}
      {assigning && d && <AssignResponsible detail={d} staff={staff} onClose={() => setAssigning(false)} onSaved={() => { setAssigning(false); refresh() }} />}
    </Modal>
  )
}

function EditSession({ detail, onClose, onSaved }: { detail: SessionDetail; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const [name, setName] = useState(detail.customer_name ?? '')
  const [phone, setPhone] = useState(detail.customer_phone?.replace(/^55/, '') ?? '')
  const [guests, setGuests] = useState(detail.guests ?? 2)
  const [notes, setNotes] = useState(detail.notes ?? '')
  const [saving, setSaving] = useState(false)
  // telefone só vai quando a pessoa pode vê-lo (o servidor esconde de quem não vê clientes)
  const phoneVisible = detail.customer_phone != null || !detail.customer_name
  async function save() {
    setSaving(true)
    const r = await run(() => supabase.rpc('update_session_info', { p_session: detail.id, p_guests: guests, p_customer_name: name,
      p_customer_phone: phoneVisible ? phone : null, p_notes: notes }), 'Dados atualizados')
    setSaving(false)
    if (r) onSaved()
  }
  return (
    <Modal open onClose={onClose} title={`Editar ${detail.table?.label ?? 'comanda'}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} disabled={phoneVisible && !!phoneIssue(phone)} onClick={save}>Salvar</Button>}>
      <Field label="Nome do cliente"><Input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {phoneVisible && <Field label="Telefone" error={phoneIssue(phone) ?? undefined}><Input inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>}
      <Stepper label="Pessoas" value={guests} onChange={setGuests} />
      <Field label="Observações"><Textarea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </Modal>
  )
}

function AssignResponsible({ detail, staff, onClose, onSaved }: { detail: SessionDetail; staff: StaffMember[]; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const [member, setMember] = useState(detail.responsible?.id ?? '')
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const r = await run(() => supabase.rpc('set_session_responsible', { p_session: detail.id, p_member: member || null }), 'Responsável atualizado')
    setSaving(false)
    if (r) onSaved()
  }
  return (
    <Modal open onClose={onClose} title={`Responsável · ${detail.table?.label ?? ''}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} onClick={save}>Salvar</Button>}>
      <Field label="Responsável pela comanda">
        <Select value={member} onChange={(e) => setMember(e.target.value)}>
          <option value="">Sem responsável</option>
          {staff.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.role}</option>)}
        </Select></Field>
      <p className="text-xs text-stone-500">A troca fica registrada no histórico da comanda.</p>
    </Modal>
  )
}

// ---- Histórico --------------------------------------------------------------------------------------

function HistoryView({ staff, tick, onOpen }: { staff: StaffMember[]; tick: number; onOpen: (id: string) => void }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const [period, setPeriod] = useState<HistoryPeriod>('today')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [responsible, setResponsible] = useState('')
  const [term, setTerm] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => { const h = setTimeout(() => setSearch(term), 300); return () => clearTimeout(h) }, [term])
  // "Hoje" no fuso da loja (o mesmo que o servidor usa), não no do aparelho.
  const tzq = useData<{ timezone: string | null }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const tz = tzq.data?.timezone || 'America/Sao_Paulo'
  const range = useMemo(() => historyRange(period, tz), [period, tz])
  const list = useData<HistoryRow[]>(() => supabase.rpc('service_history', { p_tenant: tid, p_from: range.from, p_to: range.to, p_kind: kind || null,
    p_status: status || null, p_responsible: responsible || null, p_search: search.trim() || null, p_limit: 200 }), [tid, range.from, range.to, kind, status, responsible, search])
  const reload = list.reload
  useEffect(() => { if (tick) reload() }, [tick, reload])
  const rows = list.data ?? []
  const sum = historyTotals(rows)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <SegmentedControl label="Período" value={period} onChange={setPeriod}
          options={[{ value: 'today', label: 'Hoje' }, { value: '7d', label: '7 dias' }, { value: '30d', label: '30 dias' }]} />
        <div className="w-40"><Field label="Tipo"><Select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Todos</option><option value="tab">Comandas</option><option value="table">Mesas</option></Select></Field></div>
        <div className="w-44"><Field label="Situação"><Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todas</option><option value="open">Abertas</option><option value="closed">Encerradas</option><option value="cancelled">Canceladas</option></Select></Field></div>
        {staff.length > 0 && <div className="w-52"><Field label="Responsável"><Select value={responsible} onChange={(e) => setResponsible(e.target.value)}>
          <option value="">Todos</option>{staff.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field></div>}
        <div className="min-w-48 flex-1"><Field label="Buscar"><Input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Número, mesa ou cliente" /></Field></div>
      </div>
      <p className="text-sm text-stone-600" aria-live="polite">
        {rows.length} {rows.length === 1 ? 'atendimento' : 'atendimentos'} · {sum.closed} {sum.closed === 1 ? 'encerrado' : 'encerrados'} somando <span className="tabular font-semibold text-ink">{money(sum.total)}</span>
        {sum.cancelled ? ` · ${sum.cancelled} ${sum.cancelled === 1 ? 'cancelado' : 'cancelados'}` : ''}
      </p>
      {list.loading && !list.data ? <SkeletonList rows={3} label="Carregando o histórico…" />
        : list.error && !list.data ? <Empty title="Não foi possível carregar o histórico" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>{list.error}</Empty>
        : !rows.length ? <Empty icon={History} title="Nenhum atendimento no período">Mude o período ou os filtros.</Empty> : (
          <ul className="divide-y divide-stone-100 overflow-hidden rounded-card border border-line" aria-label="Histórico de atendimentos">
            {rows.map((r) => {
              const st = sessionStatus({ status: r.status, rounds: r.rounds })
              return (
                <li key={r.id}>
                  <button type="button" onClick={() => onOpen(r.id)}
                    aria-label={`${r.label}${r.customer_name ? `, ${r.customer_name}` : ''}, ${SESSION_STATUS[st].label}, ${money(r.total)}`}
                    className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-left hover:bg-stone-50">
                    <span className="min-w-0">
                      <span className="block font-medium">{r.label}{r.customer_name && <span className="font-normal text-stone-600"> · {r.customer_name}</span>}</span>
                      <span className="text-xs text-stone-500">{dayTime(r.opened_at)}{r.closed_at ? ` – ${hhmm(r.closed_at)}` : ''}{r.responsible ? ` · ${r.responsible}` : ''}
                        {` · ${r.rounds} ${r.rounds === 1 ? 'rodada' : 'rodadas'}`}{r.payment_method ? ` · ${paymentLabel(r.payment_method)}` : ''}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge tone={SESSION_STATUS[st].tone}>{SESSION_STATUS[st].label}</Badge>
                      <span className="tabular w-24 text-right font-semibold">{money(r.total)}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
    </div>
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
  const [autoPrint, setAutoPrint] = useAutoKitchenPrint()
  const printer = useKitchenPrinter()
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
    const frame = autoPrint ? preparePrintFrame() : null // no clique: a caixa de impressão abre depois do envio
    setSending(true)
    const r = await run(() => supabase.rpc('add_table_round', { p_session: sessionId, p_items: roundPayload(lines), p_notes: notes.trim() || null }),
      'Rodada enviada para a cozinha')
    if (r && frame) await printer.send(sessionId, undefined, frame)
    else frame?.remove()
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
              <div className="mt-2"><AutoKitchenPrint checked={autoPrint} onChange={setAutoPrint} /></div>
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

/** Pago e saldo da comanda + pré-conta (todos com tables.view; o servidor não manda pagamentos a quem não fecha conta). */
function SessionBill({ sessionId, bill: b, open }: { sessionId: string; bill: Bill; open: boolean }) {
  const printer = useBillPrinter()
  const showSummary = b.discount > 0 || b.service_fee > 0 || b.paid > 0 || !open
  return (
    <section aria-label="Conta" className="space-y-2">
      {showSummary && <BillSummary bill={b} compact />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" className="min-h-11" onClick={() => printer.printDoc(open ? 'prebill' : 'closing', sessionId)}>
          <Printer className="size-4" aria-hidden />{open ? 'Imprimir pré-conta' : 'Imprimir fechamento'}</Button>
        <PaperPicker value={printer.paper} onChange={printer.setPaper} />
      </div>
    </section>
  )
}

function ManageTables({ sectors, onSectors, onClose }: { sectors: Sector[]; onSectors: () => void; onClose: () => void }) {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const list = useData<TableRow[]>(() => supabase.from('dining_tables').select('id, label, sort_order, is_active, capacity, sector_id')
    .eq('tenant_id', tid).eq('kind', 'table').order('sort_order').order('label'), [tid])
  const rows = list.data ?? []
  const [label, setLabel] = useState('')
  const [count, setCount] = useState(10)
  const [editing, setEditing] = useState<{ id: string; label: string; capacity: string; sector_id: string } | null>(null)
  const [sectorName, setSectorName] = useState('')
  const [saving, setSaving] = useState(false)
  const issue = label ? labelIssue(label, rows) : null
  const nextOrder = rows.reduce((m, r) => Math.max(m, r.sort_order), 0) + 1
  const sectorTaken = sectors.some((s) => s.name.trim().toLowerCase() === sectorName.trim().toLowerCase())
  const sectorOf = (id: string | null) => sectors.find((s) => s.id === id)?.name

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
    const cap = editing.capacity.trim() ? Number(editing.capacity) : null
    const r = await run(() => supabase.from('dining_tables').update({ label: editing.label.trim().replace(/\s+/g, ' '), capacity: cap, sector_id: editing.sector_id || null })
      .eq('id', editing.id).select(), cap === (rows.find((x) => x.id === editing.id)?.capacity ?? null) && (editing.sector_id || null) === (rows.find((x) => x.id === editing.id)?.sector_id ?? null) ? 'Nome atualizado' : 'Mesa atualizada')
    if (r) { setEditing(null); list.reload() }
  }
  async function setActive(row: TableRow, active: boolean) {
    const r = await run(() => supabase.from('dining_tables').update({ is_active: active }).eq('id', row.id).select(), active ? `${row.label} reativada` : `${row.label} desativada`)
    if (r) list.reload()
  }
  async function remove(row: TableRow) {
    if (!(await confirmAction({ title: `Apagar ${row.label}?`, message: 'Só mesas sem nenhum atendimento podem ser apagadas. Com histórico, desative.', confirmLabel: 'Apagar', tone: 'danger' }))) return
    const r = await run(() => supabase.rpc('delete_dining_table', { p_table: row.id }), `${row.label} apagada`)
    if (r) list.reload()
  }
  async function addSector() {
    const v = sectorName.trim().replace(/\s+/g, ' ')
    if (!v || sectorTaken) return
    const r = await run(() => supabase.from('dining_sectors').insert({ tenant_id: tid, name: v, sort_order: sectors.length + 1 }).select(), `Setor ${v} criado`)
    if (r) { setSectorName(''); onSectors() }
  }
  async function removeSector(s: Sector) {
    if (!(await confirmAction({ title: `Apagar o setor ${s.name}?`, message: 'As mesas desse setor continuam cadastradas, só ficam sem setor.', confirmLabel: 'Apagar setor', tone: 'danger' }))) return
    const r = await run(() => supabase.from('dining_sectors').delete().eq('id', s.id).select(), `Setor ${s.name} apagado`)
    if (r) { onSectors(); list.reload() }
  }

  const capIssue = editing && editing.capacity.trim() && !(/^\d+$/.test(editing.capacity.trim()) && Number(editing.capacity) >= 1 && Number(editing.capacity) <= 99) ? 'De 1 a 99' : null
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
                <form className="flex flex-1 flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); rename() }}>
                  <div className="min-w-40 flex-1"><Input aria-label={`Novo nome para ${r.label}`} autoFocus maxLength={40} value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} /></div>
                  <div className="w-24"><Input aria-label={`Lugares da ${r.label}`} inputMode="numeric" maxLength={2} placeholder="Lugares" value={editing.capacity} onChange={(e) => setEditing({ ...editing, capacity: e.target.value })} /></div>
                  {sectors.length > 0 && (
                    <div className="w-40"><Select aria-label={`Setor da ${r.label}`} value={editing.sector_id} onChange={(e) => setEditing({ ...editing, sector_id: e.target.value })}>
                      <option value="">Sem setor</option>{sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></div>)}
                  <Button type="submit" disabled={!!labelIssue(editing.label, rows, r.id) || !!capIssue}>Salvar</Button>
                  <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                  {capIssue && <p className="w-full text-xs text-danger-700">Lugares: {capIssue}</p>}
                </form>
              ) : (
                <>
                  <span className={cn('font-medium', !r.is_active && 'text-stone-400')}>{r.label}
                    {(r.capacity || r.sector_id) && <span className="ml-2 text-xs font-normal text-stone-500">{[sectorOf(r.sector_id), r.capacity ? `${r.capacity} lugares` : null].filter(Boolean).join(' · ')}</span>}
                    {!r.is_active && <span className="ml-2 text-xs font-normal">(desativada)</span>}</span>
                  <span className="flex gap-1">
                    <Button variant="ghost" onClick={() => setEditing({ id: r.id, label: r.label, capacity: r.capacity ? String(r.capacity) : '', sector_id: r.sector_id ?? '' })} aria-label={`Renomear ${r.label}`}>Renomear</Button>
                    <Button variant="ghost" onClick={() => setActive(r, !r.is_active)} aria-label={`${r.is_active ? 'Desativar' : 'Reativar'} ${r.label}`}>{r.is_active ? 'Desativar' : 'Reativar'}</Button>
                    <Button variant="ghost" onClick={() => remove(r)} aria-label={`Apagar ${r.label}`}><Trash2 className="size-4" aria-hidden /></Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-stone-500">Mesas desativadas somem do quadro e não abrem comanda; o histórico é preservado. Só mesa sem atendimento pode ser apagada.</p>
      <section className="space-y-2 border-t border-line pt-3" aria-labelledby="setores-h">
        <h3 id="setores-h" className="text-sm font-semibold">Setores</h3>
        <p className="text-sm text-stone-600">Agrupe as mesas por área (Salão, Varanda, Área externa) para filtrar o quadro.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); addSector() }}>
          <div className="min-w-48 flex-1"><Field label="Novo setor" error={sectorName && sectorTaken ? 'Já existe um setor com esse nome' : undefined}>
            <Input value={sectorName} maxLength={40} onChange={(e) => setSectorName(e.target.value)} placeholder="Ex.: Varanda" /></Field></div>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={!sectorName.trim() || sectorTaken}>Criar setor</Button>
        </form>
        {sectors.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Setores cadastrados">
            {sectors.map((s) => (
              <li key={s.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-white py-1 pl-3 pr-1 text-sm">
                {s.name}
                <button type="button" aria-label={`Apagar setor ${s.name}`} onClick={() => removeSector(s)}
                  className="grid size-8 place-items-center rounded-full text-stone-500 hover:bg-stone-100"><Trash2 className="size-3.5" aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Modal>
  )
}
