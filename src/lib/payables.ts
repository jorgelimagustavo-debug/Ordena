// Contas a pagar (migration 0040): rótulos, tipos e regras de data usadas na tela.
// As regras de data espelham private.payables_dates no banco (a geração real das contas acontece lá);
// aqui servem só para mostrar a prévia dos próximos vencimentos no formulário.

export type PayableKind = 'expense' | 'payroll'
export type Frequency = 'once' | 'weekly' | 'biweekly' | 'monthly' | 'yearly'
export type JobTitle = 'courier' | 'cook' | 'attendant' | 'manager' | 'waiter'
export type BillStatus = 'pending' | 'paid' | 'cancelled'
export type Bucket = 'overdue' | 'today' | 'upcoming' | 'paid' | 'cancelled'

export const CATEGORIES: Record<string, string> = {
  energia: 'Energia (luz)', agua: 'Água', aluguel: 'Aluguel', internet: 'Internet', gas: 'Gás', telefone: 'Telefone',
  fornecedor: 'Fornecedor', impostos: 'Impostos e taxas', manutencao: 'Manutenção', salario: 'Pagamento da equipe', outros: 'Outros',
}
export const EXPENSE_CATEGORIES = Object.keys(CATEGORIES).filter((k) => k !== 'salario')

export const FREQUENCIES: Record<Frequency, string> = {
  once: 'Uma vez', weekly: 'Semanal', biweekly: 'Quinzenal (a cada 14 dias)', monthly: 'Mensal', yearly: 'Anual',
}

/** Cargos de pagamento (não são papéis de acesso: Garçom não cria login nem permissão). */
export const JOB_TITLES: Record<JobTitle, string> = {
  courier: 'Entregador', cook: 'Cozinheiro(a)', attendant: 'Atendente', manager: 'Gerente', waiter: 'Garçom',
}

export const PAY_METHODS: Record<string, string> = {
  pix: 'Pix', cash: 'Dinheiro', card: 'Cartão', boleto: 'Boleto', transfer: 'Transferência', other: 'Outra',
}

/** Cargo sugerido a partir do papel de acesso do membro (só sugestão; o cargo de pagamento pode ser outro). */
export function suggestJobTitle(baseRole: string | null | undefined): JobTitle {
  switch (baseRole) {
    case 'courier': return 'courier'
    case 'kitchen': return 'cook'
    case 'manager': return 'manager'
    case 'waiter': return 'waiter'
    default: return 'attendant'
  }
}

export interface Bill {
  id: string; rule_id: string; kind: PayableKind; category: string; description: string; supplier: string | null
  payee_id: string | null; payee_name: string | null; job_title: JobTitle | null; competence: string; due_date: string
  amount: number; is_adjusted: boolean; status: BillStatus; payment_method: string | null; paid_at: string | null
  financial_transaction_id: string | null; frequency: Frequency
}
export interface Rule {
  id: string; kind: PayableKind; category: string; description: string; supplier: string | null; payee_id: string | null
  amount: number; frequency: Frequency; day_of_month: number | null; start_date: string; end_date: string | null
  payment_method: string | null; notes: string | null; is_active: boolean; created_on: string
}
export interface Payee {
  id: string; name: string; job_title: JobTitle; tenant_user_id: string | null; courier_id: string | null
  notes: string | null; is_active: boolean; linked: boolean
}
export interface Overview {
  today: string; from: string; to: string; bills: Bill[]; rules: Rule[]; payees: Payee[]
  candidates: { members: { id: string; name: string; base_role: string; role_name: string }[]; couriers: { id: string; name: string }[] } | null
  settings?: { remind_days: number }
  summary: { overdue_count: number; overdue_amount: number; today_count: number; today_amount: number
    soon_count?: number; soon_amount?: number
    next30_count: number; next30_amount: number; paid_month_amount: number }
}
/** Lembretes (payables_reminders): hoje, atrasadas e as que vencem nos próximos `remind_days` dias (aviso antecipado, 0041). */
export interface Reminders {
  today: string; today_count: number; today_amount: number; overdue_count: number; overdue_amount: number
  payroll_today: number; payroll_overdue: number
  remind_days?: number; soon_count?: number; soon_amount?: number; payroll_soon?: number; soon_next?: string | null
}
type ReminderCounts = Pick<Reminders, 'today_count' | 'overdue_count'> & Partial<Pick<Reminders, 'soon_count' | 'remind_days'>>

/** Antecedência do aviso: padrão 3 dias; 0 = só no dia do vencimento. */
export const DEFAULT_REMIND_DAYS = 3
export const REMIND_DAY_OPTIONS = [0, 1, 2, 3, 5, 7, 10, 15] as const
export const remindLabel = (n: number) => (n === 0 ? 'Só no dia do vencimento' : n === 1 ? '1 dia antes' : `${n} dias antes`)

// ---- Datas (texto ISO "AAAA-MM-DD", sem fuso: o "hoje" vem do banco, no fuso da loja) ----
const toDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const toIso = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (iso: string, n: number) => { const d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return toIso(d) }
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()
export const diffDays = (a: string, b: string) => Math.round((toDate(a).getTime() - toDate(b).getTime()) / 86400000)

/** Vencimentos de uma regra entre `from` e `until` (inclusive). Igual a private.payables_dates. */
export function occurrences(frequency: Frequency, start: string, dayOfMonth: number | null, from: string, until: string, max = 400): string[] {
  const out: string[] = []
  const f = from > start ? from : start
  if (!until || f > until) return out
  if (frequency === 'once') return start >= from && start <= until ? [start] : out
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = frequency === 'weekly' ? 7 : 14
    let d = addDays(start, Math.ceil(diffDays(f, start) / step) * step)
    while (d <= until && out.length < max) { out.push(d); d = addDays(d, step) }
    return out
  }
  const s = toDate(start), fd = toDate(f)
  if (frequency === 'monthly') {
    const day = dayOfMonth ?? s.getUTCDate()
    let y = fd.getUTCFullYear(), m = fd.getUTCMonth()
    for (;;) {
      const d = toIso(new Date(Date.UTC(y, m, Math.min(day, daysIn(y, m)))))
      if (d > until || out.length >= max) break
      if (d >= f) out.push(d)
      m++; if (m > 11) { m = 0; y++ }
    }
    return out
  }
  // anual: mesmo dia e mês do início (29/02 vira 28/02 nos anos comuns)
  const day = s.getUTCDate(), mon = s.getUTCMonth()
  for (let y = fd.getUTCFullYear(); out.length < max; y++) {
    const d = toIso(new Date(Date.UTC(y, mon, Math.min(day, daysIn(y, mon)))))
    if (d > until) break
    if (d >= f) out.push(d)
  }
  return out
}

/** Primeiros vencimentos que a regra vai gerar (prévia do formulário). Recorrência não volta antes de hoje. */
export function previewDates(frequency: Frequency, start: string, dayOfMonth: number | null, endDate: string | null, today: string, n = 3): string[] {
  if (!start) return []
  const from = frequency === 'once' ? start : (start > today ? start : today)
  const horizon = addDays(from, frequency === 'yearly' ? 366 * n : 62 * n)
  const until = endDate && endDate < horizon ? endDate : horizon
  return occurrences(frequency, start, frequency === 'monthly' ? dayOfMonth : null, from, until, n)
}

export function bucketOf(b: Pick<Bill, 'status' | 'due_date'>, today: string): Bucket {
  if (b.status === 'paid') return 'paid'
  if (b.status === 'cancelled') return 'cancelled'
  if (b.due_date < today) return 'overdue'
  if (b.due_date === today) return 'today'
  return 'upcoming'
}

/** "vence hoje", "venceu há 3 dias", "vence amanhã", "vence em 5 dias" */
export function dueLabel(due: string, today: string): string {
  const d = diffDays(due, today)
  if (d === 0) return 'vence hoje'
  if (d === 1) return 'vence amanhã'
  if (d === -1) return 'venceu ontem'
  return d < 0 ? `venceu há ${-d} dias` : `vence em ${d} dias`
}

/** Texto do lembrete (menu, Início, aviso do dia e tela). Vazio quando não há nada atrasado, para hoje ou para os próximos dias. */
export function reminderText(r: ReminderCounts | null | undefined): string {
  if (!r) return ''
  const parts: string[] = []
  if (r.overdue_count) parts.push(`${r.overdue_count} ${r.overdue_count === 1 ? 'conta atrasada' : 'contas atrasadas'}`)
  if (r.today_count) parts.push(`${r.today_count} ${r.today_count === 1 ? 'conta vence hoje' : 'contas vencem hoje'}`)
  const soon = r.soon_count ?? 0
  if (soon) {
    const days = r.remind_days ?? DEFAULT_REMIND_DAYS
    const when = days === 1 ? 'amanhã' : `nos próximos ${days} dias`
    parts.push(`${soon} ${soon === 1 ? 'conta vence' : 'contas vencem'} ${when}`)
  }
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}` : parts.join('')
}

/** Total do número no menu: atrasadas + hoje + as que vencem em breve. */
export const pendingTotal = (r: ReminderCounts | null | undefined) => (r ? r.today_count + r.overdue_count + (r.soon_count ?? 0) : 0)

/** Cor do aviso: vermelho com atrasada, amarelo com conta de hoje, azul quando só há contas chegando. */
export function reminderTone(r: ReminderCounts | null | undefined): 'danger' | 'warning' | 'info' {
  if (r?.overdue_count) return 'danger'
  if (r?.today_count) return 'warning'
  return 'info'
}

/** Conta pendente que entra no aviso antecipado (vence depois de hoje, dentro da antecedência). */
export const isSoon = (b: Pick<Bill, 'status' | 'due_date'>, today: string, remindDays: number) =>
  b.status === 'pending' && b.due_date > today && diffDays(b.due_date, today) <= remindDays

/** Assinatura dos lembretes: muda quando algo relevante muda (para atualizar a tela aberta sozinha). */
export const reminderKey = (r: Reminders | null | undefined) =>
  r ? [r.today, r.remind_days, r.overdue_count, r.overdue_amount, r.today_count, r.today_amount, r.soon_count, r.soon_amount].join('|') : ''

/** Data ISO → "dd/mm/aaaa" sem passar pelo fuso do navegador. */
export const brDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')
