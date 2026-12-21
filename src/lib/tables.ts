// Regras puras do Garçom Mesa (quadro do salão, comanda e rodada). Sem acesso a banco:
// preço, disponibilidade e permissões continuam decididos pelo servidor (add_table_round/close_table).
import { billEventText } from './tableBill'
import { transferEventText } from './tableTransfer'
import { kitchenEventText } from './kitchenTicket'
import { addDays, todayIn } from './shiftReport'

export interface BoardSession { id: string; opened_at: string; guests: number | null; rounds: number; total: number
  pending: number; ready: number; last_round_at: string | null
  // ORDENA Comandas (0042): opcionais para continuar aceitando o formato antigo
  customer_name?: string | null; notes?: string | null; responsible_id?: string | null; responsible_name?: string | null
  payment_requested_at?: string | null }
export type TableKind = 'table' | 'tab'
export type ManualStatus = 'available' | 'reserved' | 'cleaning'
export interface BoardTable { id: string; label: string; sort_order: number; session: BoardSession | null
  kind?: TableKind; tab_number?: number | null; name?: string | null; capacity?: number | null
  sector_id?: string | null; sector_name?: string | null; manual_status?: ManualStatus; is_active?: boolean }

export interface RoundItem { name: string; quantity: number; addons: { name: string }[] | null; notes: string | null; total: number }
export interface Round { id: string; number: number; status: string; total: number; notes: string | null; created_at: string
  payment_status: string; items: RoundItem[] | null }
export interface SessionEvent { kind: string; at: string; by: string | null; data: Record<string, unknown> | null }
export interface SessionDetail { id: string; status: 'open' | 'closed' | 'cancelled'; guests: number | null; opened_at: string
  closed_at: string | null; payment_method: string | null; payment_methods: string[] | null
  table: { id: string; label: string; kind?: TableKind; tab_number?: number | null; name?: string | null } | null; total: number; rounds: Round[]
  customer_name?: string | null; customer_phone?: string | null; customer_linked?: boolean; notes?: string | null
  responsible?: { id: string; name: string | null } | null; payment_requested_at?: string | null; events?: SessionEvent[] }

export type TableState = 'free' | 'open' | 'ready'

/** Situação da mesa no quadro: livre, ocupada ou com rodada pronta para servir. */
export function tableState(t: Pick<BoardTable, 'session'>): TableState {
  if (!t.session) return 'free'
  return t.session.ready > 0 ? 'ready' : 'open'
}

/** "35 min", "1 h 05" — há quanto tempo a mesa está aberta. */
export function openedFor(openedAt: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - new Date(openedAt).getTime()) / 60000))
  if (m < 1) return 'agora'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`
}

/** Texto acessível do cartão da mesa (lido por leitor de tela e usado nos testes). */
export function tableSummary(t: BoardTable, fmt: (v: number) => string, now = Date.now()): string {
  const s = t.session
  if (!s) return `${t.label}, ${t.manual_status === 'reserved' ? 'reservada' : t.manual_status === 'cleaning' ? 'aguardando limpeza' : 'livre'}`
  const parts = [`${t.label}, ${t.kind === 'tab' ? 'aberta' : 'ocupada'} há ${openedFor(s.opened_at, now)}`, `${s.rounds} ${s.rounds === 1 ? 'rodada' : 'rodadas'}`, fmt(Number(s.total))]
  if (s.customer_name) parts.push(s.customer_name)
  if (s.ready > 0) parts.push(`${s.ready} pronta${s.ready > 1 ? 's' : ''} para servir`)
  if (s.payment_requested_at) parts.push('aguardando pagamento')
  return parts.join(', ')
}

/** Rodadas que ainda impedem fechar a conta (servidor recusa com "Há rodadas ainda em preparo"). */
export const IN_PROGRESS = ['pending', 'confirmed', 'preparing']
export function blockingRounds(d: Pick<SessionDetail, 'rounds'>): Round[] {
  return d.rounds.filter((r) => IN_PROGRESS.includes(r.status))
}
export const activeRounds = (d: Pick<SessionDetail, 'rounds'>) => d.rounds.filter((r) => r.status !== 'cancelled')

// ---- Rodada em montagem (no aparelho do garçom) -------------------------------------------

export interface TabLine { key: string; product_id?: string; combo_id?: string; name: string; unit: number; quantity: number
  addon_ids: string[]; addon_names: string[]; notes: string }

const lineKey = (l: Omit<TabLine, 'key' | 'quantity'>) =>
  [l.product_id ?? '', l.combo_id ?? '', [...l.addon_ids].sort().join('+'), l.notes.trim().toLowerCase()].join('|')

/** Junta itens iguais (mesmo produto, opções e observação) somando a quantidade; limite 99 por linha. */
export function addLine(lines: TabLine[], l: Omit<TabLine, 'key'>): TabLine[] {
  const key = lineKey(l)
  const found = lines.find((x) => x.key === key)
  if (found) return lines.map((x) => (x.key === key ? { ...x, quantity: Math.min(99, x.quantity + l.quantity) } : x))
  return [...lines, { ...l, notes: l.notes.trim(), quantity: Math.min(99, Math.max(1, l.quantity)), key }]
}

/** Muda a quantidade; zero remove a linha. */
export function setQuantity(lines: TabLine[], key: string, quantity: number): TabLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key)
  return lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(99, quantity) } : l))
}

export const linesCount = (lines: TabLine[]) => lines.reduce((s, l) => s + l.quantity, 0)
/** Estimativa para o garçom; o valor cobrado é o que o servidor calcula. */
export const linesTotal = (lines: TabLine[]) => Math.round(lines.reduce((s, l) => s + l.unit * l.quantity, 0) * 100) / 100

/** Formato aceito por add_table_round (o servidor ignora qualquer preço enviado). */
export function roundPayload(lines: TabLine[]) {
  return lines.map((l) => l.combo_id
    ? { combo_id: l.combo_id, quantity: l.quantity, ...(l.notes ? { notes: l.notes } : {}) }
    : { product_id: l.product_id, quantity: l.quantity, addon_ids: l.addon_ids, ...(l.notes ? { notes: l.notes } : {}) })
}

// ---- Cadastro de mesas ---------------------------------------------------------------------

/** Nome normalizado para comparar (o banco recusa repetidos sem diferenciar maiúsculas e espaços). */
export const normLabel = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** Problema no nome da mesa, ou null. */
export function labelIssue(label: string, existing: { id?: string; label: string }[], selfId?: string): string | null {
  const v = label.trim().replace(/\s+/g, ' ')
  if (!v) return 'Informe o nome da mesa'
  if (v.length > 40) return 'Use até 40 caracteres'
  if (existing.some((t) => t.id !== selfId && normLabel(t.label) === normLabel(v))) return 'Já existe uma mesa com esse nome'
  return null
}

/** "Mesa 1".."Mesa N" para cadastro rápido, pulando nomes que já existem; próxima ordem depois da última. */
export function quickLabels(count: number, existing: { label: string; sort_order?: number }[], prefix = 'Mesa'): { label: string; sort_order: number }[] {
  const taken = new Set(existing.map((t) => normLabel(t.label)))
  let order = existing.reduce((m, t) => Math.max(m, t.sort_order ?? 0), 0)
  const out: { label: string; sort_order: number }[] = []
  for (let n = 1; out.length < Math.min(Math.max(count, 0), 100) && n <= 999; n++) {
    const label = `${prefix} ${n}`
    if (taken.has(normLabel(label))) continue
    out.push({ label, sort_order: ++order })
  }
  return out
}

// ---- ORDENA Comandas (0042) ------------------------------------------------------------------

/** Situação da comanda: Aberta (sem pedidos), Em atendimento, Aguardando pagamento, Encerrada ou Cancelada. */
export type SessionStatus = 'open' | 'serving' | 'awaiting_payment' | 'closed' | 'cancelled'
export const SESSION_STATUS: Record<SessionStatus, { label: string; tone: string }> = {
  open: { label: 'Aberta', tone: 'stone' },
  serving: { label: 'Em atendimento', tone: 'blue' },
  awaiting_payment: { label: 'Aguardando pagamento', tone: 'amber' },
  closed: { label: 'Encerrada', tone: 'green' },
  cancelled: { label: 'Cancelada', tone: 'red' },
}
export function sessionStatus(s: { status?: string; rounds: number | unknown[]; payment_requested_at?: string | null }): SessionStatus {
  if (s.status === 'closed' || s.status === 'cancelled') return s.status
  if (s.payment_requested_at) return 'awaiting_payment'
  const n = Array.isArray(s.rounds) ? s.rounds.filter((r) => (r as Round).status !== 'cancelled').length : s.rounds
  return n > 0 ? 'serving' : 'open'
}

/** Situação da mesa no salão (para o cartão e os filtros). */
export type TableStatus = 'free' | 'reserved' | 'cleaning' | 'occupied' | 'awaiting_payment'
export const TABLE_STATUS: Record<TableStatus, string> = {
  free: 'Livre', reserved: 'Reservada', cleaning: 'Aguardando limpeza', occupied: 'Ocupada', awaiting_payment: 'Aguardando pagamento',
}
export function tableStatus(t: Pick<BoardTable, 'session' | 'manual_status'>): TableStatus {
  if (t.session) return t.session.payment_requested_at ? 'awaiting_payment' : 'occupied'
  return t.manual_status === 'reserved' ? 'reserved' : t.manual_status === 'cleaning' ? 'cleaning' : 'free'
}

export const tabLabel = (n: number) => `Comanda ${String(n).padStart(2, '0')}`
export const isTab = (t: Pick<BoardTable, 'kind'>) => t.kind === 'tab'

/** Mesas do salão e comandas abertas, separadas, na ordem do quadro. */
export function splitBoard(items: BoardTable[]): { tables: BoardTable[]; tabs: BoardTable[] } {
  return { tables: items.filter((t) => !isTab(t)), tabs: items.filter((t) => isTab(t) && t.session) }
}

/** Busca por número, rótulo, nome da mesa ou cliente (sem diferenciar acentos e maiúsculas). */
const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
export function matchBoard(t: BoardTable, term: string): boolean {
  const q = fold(term)
  if (!q) return true
  if (t.tab_number != null && /^\d+$/.test(q) && Number(q) === t.tab_number) return true
  return [t.label, t.name ?? '', t.session?.customer_name ?? '', t.session?.responsible_name ?? ''].some((v) => fold(v).includes(q))
}

export interface BoardStats { tabs: number; tables: number; occupied: number; awaiting: number; ready: number; open_total: number }
export function boardStats(items: BoardTable[]): BoardStats {
  const { tables, tabs } = splitBoard(items)
  const open = items.filter((t) => t.session)
  return {
    tabs: tabs.length, tables: tables.length, occupied: tables.filter((t) => t.session).length,
    awaiting: open.filter((t) => t.session!.payment_requested_at).length,
    ready: open.reduce((n, t) => n + (t.session!.ready ?? 0), 0),
    open_total: Math.round(open.reduce((n, t) => n + Number(t.session!.total ?? 0), 0) * 100) / 100,
  }
}

/** Telefone opcional: vazio vale; se informado, precisa de DDD + número (10 a 13 dígitos). */
export function phoneIssue(v: string): string | null {
  const d = v.replace(/\D/g, '')
  if (!d) return null
  return d.length >= 10 && d.length <= 13 ? null : 'Informe DDD e número'
}

/** Número da comanda digitado: vazio = automático; senão 1 a 9999. */
export function tabNumberIssue(v: string): string | null {
  if (!v.trim()) return null
  if (!/^\d+$/.test(v.trim())) return 'Use só números'
  const n = Number(v)
  return n >= 1 && n <= 9999 ? null : 'De 1 a 9999'
}

/** Texto da linha do tempo da comanda. */
export function eventText(e: SessionEvent, fmt: (v: number) => string): string {
  const d = (e.data ?? {}) as Record<string, string | number | undefined>
  switch (e.kind) {
    case 'opened': return `Aberta${d.guests ? ` para ${d.guests} ${Number(d.guests) > 1 ? 'pessoas' : 'pessoa'}` : ''}`
    case 'round_added': return `Rodada #${d.number ?? ''} lançada${d.total != null ? ` · ${fmt(Number(d.total))}` : ''}`
    case 'transferred': return `Trocada de ${d.from ?? '?'} para ${d.to ?? '?'}${d.reason ? ` · ${d.reason}` : ''}`
    case 'bill_requested': return 'Conta pedida'
    case 'bill_request_cancelled': return 'Pedido de conta desfeito'
    case 'responsible_changed': return d.to ? `Responsável: ${d.to}` : 'Responsável removido'
    case 'info_updated': return 'Dados da comanda atualizados'
    case 'closed': return `Conta fechada${d.total != null ? ` · ${fmt(Number(d.total))}` : ''}`
    case 'cancelled': return 'Comanda cancelada (sem pedidos)'
    default: return billEventText(e.kind, d, fmt) ?? transferEventText(e.kind, d, fmt) ?? kitchenEventText(e.kind, d) ?? e.kind
  }
}

export interface HistoryRow { id: string; status: 'open' | 'closed' | 'cancelled'; label: string; kind: TableKind; tab_number: number | null
  customer_name: string | null; guests: number | null; responsible: string | null; opened_at: string; closed_at: string | null
  payment_method: string | null; rounds: number; total: number }

/** Período do histórico em datas (AAAA-MM-DD) no fuso da loja: hoje, 7 ou 30 dias. O servidor (service_history)
 *  compara as datas também no fuso da loja; usar o relógio do navegador trocava o dia depois das 21h de Brasília
 *  quando o aparelho estava em UTC. */
export type HistoryPeriod = 'today' | '7d' | '30d'
export function historyRange(period: HistoryPeriod, timeZone: string, now: number | Date = Date.now()): { from: string; to: string } {
  const to = todayIn(timeZone, typeof now === 'number' ? now : now.getTime())
  return { from: addDays(to, period === 'today' ? 0 : period === '7d' ? -6 : -29), to }
}

/** Resumo do histórico filtrado: quantas encerradas e quanto somaram. */
export function historyTotals(rows: HistoryRow[]): { closed: number; cancelled: number; open: number; total: number } {
  return rows.reduce((a, r) => ({ ...a, [r.status]: a[r.status] + 1, total: a.total + (r.status === 'closed' ? Number(r.total) : 0) }),
    { closed: 0, cancelled: 0, open: 0, total: 0 })
}
