// Regras puras do Garçom Mesa (quadro do salão, comanda e rodada). Sem acesso a banco:
// preço, disponibilidade e permissões continuam decididos pelo servidor (add_table_round/close_table).

export interface BoardSession { id: string; opened_at: string; guests: number | null; rounds: number; total: number
  pending: number; ready: number; last_round_at: string | null }
export interface BoardTable { id: string; label: string; sort_order: number; session: BoardSession | null }

export interface RoundItem { name: string; quantity: number; addons: { name: string }[] | null; notes: string | null; total: number }
export interface Round { id: string; number: number; status: string; total: number; notes: string | null; created_at: string
  payment_status: string; items: RoundItem[] | null }
export interface SessionDetail { id: string; status: 'open' | 'closed' | 'cancelled'; guests: number | null; opened_at: string
  closed_at: string | null; payment_method: string | null; payment_methods: string[] | null
  table: { id: string; label: string } | null; total: number; rounds: Round[] }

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
  if (!s) return `${t.label}, livre`
  const parts = [`${t.label}, ocupada há ${openedFor(s.opened_at, now)}`, `${s.rounds} ${s.rounds === 1 ? 'rodada' : 'rodadas'}`, fmt(Number(s.total))]
  if (s.ready > 0) parts.push(`${s.ready} pronta${s.ready > 1 ? 's' : ''} para servir`)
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
