// CONNECT CRM — regras puras (sem rede): segmentação, categorias VIP, recuperação, aniversariantes,
// duplicados por telefone, mensagens com variáveis, públicos de campanha, indicadores e CSV.
// Os dados chegam de crm_dataset (banco, RLS + recurso crm). Nada aqui inventa números: sem dados
// suficientes, a função devolve null/[] e a tela diz isso.
import { addDays, todayIn, zonedToUtc } from './shiftReport'

const DAY = 86_400_000

// ---------------------------------------------------------------- critérios
export interface CrmTier { name: string; min_orders: number; min_spent: number; max_avg_gap_days: number | null; min_days_customer: number | null }
export interface CrmSettings {
  inactive_days: number; new_days: number; recovery_windows: number[]
  frequent_min_orders: number; frequent_max_gap_days: number; at_risk_factor: number
  high_ticket_min: number | null; vip_tiers: CrmTier[]
}

/** Padrão da migração 0038 (o lojista ajusta em Configurações). */
export const DEFAULT_SETTINGS: CrmSettings = {
  inactive_days: 60, new_days: 30, recovery_windows: [15, 30, 45, 60, 90],
  frequent_min_orders: 3, frequent_max_gap_days: 30, at_risk_factor: 2, high_ticket_min: null,
  vip_tiers: [
    { name: 'Bronze', min_orders: 3, min_spent: 150, max_avg_gap_days: null, min_days_customer: null },
    { name: 'Prata', min_orders: 5, min_spent: 400, max_avg_gap_days: null, min_days_customer: null },
    { name: 'Ouro', min_orders: 10, min_spent: 1000, max_avg_gap_days: null, min_days_customer: null },
    { name: 'VIP', min_orders: 20, min_spent: 2500, max_avg_gap_days: null, min_days_customer: null },
  ],
}

const num = (v: unknown, d: number) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v))
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** Lê os critérios vindos do banco (linha ausente = padrão). */
export function parseSettings(raw: Partial<Record<keyof CrmSettings, unknown>> | null | undefined): CrmSettings {
  if (!raw) return { ...DEFAULT_SETTINGS, vip_tiers: DEFAULT_SETTINGS.vip_tiers.map((t) => ({ ...t })) }
  const tiers = Array.isArray(raw.vip_tiers) ? (raw.vip_tiers as Record<string, unknown>[]) : DEFAULT_SETTINGS.vip_tiers
  return {
    inactive_days: num(raw.inactive_days, 60), new_days: num(raw.new_days, 30),
    recovery_windows: (Array.isArray(raw.recovery_windows) ? (raw.recovery_windows as unknown[]).map(Number).filter((n) => n > 0) : [15, 30, 45, 60, 90])
      .sort((a, b) => a - b),
    frequent_min_orders: num(raw.frequent_min_orders, 3), frequent_max_gap_days: num(raw.frequent_max_gap_days, 30),
    at_risk_factor: num(raw.at_risk_factor, 2), high_ticket_min: numOrNull(raw.high_ticket_min),
    vip_tiers: tiers.map((t) => ({ name: String(t.name ?? ''), min_orders: num(t.min_orders, 1), min_spent: num(t.min_spent, 0),
      max_avg_gap_days: numOrNull(t.max_avg_gap_days), min_days_customer: numOrNull(t.min_days_customer) })),
  }
}

/** Mesmas faixas das checagens do banco; devolve a primeira mensagem de erro, ou null. */
export function validateSettings(s: CrmSettings): string | null {
  const int = (n: number) => Number.isInteger(n)
  if (!int(s.inactive_days) || s.inactive_days < 7 || s.inactive_days > 730) return 'Inativo: entre 7 e 730 dias.'
  if (!int(s.new_days) || s.new_days < 1 || s.new_days > 365) return 'Cliente novo: entre 1 e 365 dias.'
  if (!s.recovery_windows.length || s.recovery_windows.length > 8 || s.recovery_windows.some((d) => !int(d) || d < 1 || d > 730))
    return 'Recuperação: de 1 a 8 períodos, cada um entre 1 e 730 dias.'
  if (!int(s.frequent_min_orders) || s.frequent_min_orders < 2 || s.frequent_min_orders > 1000) return 'Frequente: pelo menos 2 pedidos.'
  if (!int(s.frequent_max_gap_days) || s.frequent_max_gap_days < 1 || s.frequent_max_gap_days > 365) return 'Frequente: intervalo entre 1 e 365 dias.'
  if (!(s.at_risk_factor >= 1.2 && s.at_risk_factor <= 10)) return 'Em risco: fator entre 1,2 e 10.'
  if (s.high_ticket_min !== null && !(s.high_ticket_min > 0)) return 'Alto ticket: valor maior que zero (ou automático).'
  if (s.vip_tiers.length > 6) return 'Até 6 categorias VIP.'
  for (const t of s.vip_tiers) {
    if (!t.name.trim() || t.name.trim().length > 30) return 'Cada categoria precisa de um nome (até 30 caracteres).'
    if (!int(t.min_orders) || t.min_orders < 1) return `${t.name}: pedidos mínimos a partir de 1.`
    if (!(t.min_spent >= 0)) return `${t.name}: valor mínimo não pode ser negativo.`
    if (t.max_avg_gap_days !== null && !(t.max_avg_gap_days > 0)) return `${t.name}: intervalo médio maior que zero (ou vazio).`
    if (t.min_days_customer !== null && !(t.min_days_customer >= 0)) return `${t.name}: tempo de relacionamento não pode ser negativo.`
  }
  return null
}

// ---------------------------------------------------------------- telefone
/** Igual a private.crm_phone e à vitrine: só dígitos, sem zeros à esquerda; DDD + número ganha o 55. */
export function normalizePhone(p: string | null | undefined): string {
  const d = (p ?? '').replace(/\D/g, '').replace(/^0+/, '')
  return d.length === 10 || d.length === 11 ? '55' + d : d
}
/** Igual a private.crm_phone_key: no Brasil, DDD + 8 últimos dígitos (com/sem o 9 extra, com/sem 55). */
export function phoneKey(p: string | null | undefined): string {
  const d = normalizePhone(p)
  return /^55[1-9]\d9?\d{8}$/.test(d) ? d.slice(2, 4) + d.slice(-8) : d
}
export const formatPhone = (p: string) => {
  const d = normalizePhone(p)
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d)
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : `+${d}`
}

// ---------------------------------------------------------------- clientes
export interface CrmCustomerRow {
  id: string; name: string; phone: string; email: string | null; birth_date: string | null; consent: boolean; tags: string[]
  orders_count: number; total_spent: number; first_order_at: string | null; last_order_at: string | null; created_at: string
  last_contact_at: string | null
}
export type Segment = 'new' | 'recurrent' | 'frequent' | 'vip' | 'inactive' | 'at_risk' | 'high_ticket'
export interface CrmCustomer extends CrmCustomerRow {
  segments: Segment[]; tier: string | null; tierIndex: number; daysSince: number | null; daysAsCustomer: number | null
  avgGap: number | null; avgTicket: number | null; active: boolean
}

export const SEGMENTS: Record<Segment, { label: string; tone: string; hint: (s: CrmSettings) => string }> = {
  new: { label: 'Novos', tone: 'blue', hint: (s) => `1ª compra nos últimos ${s.new_days} dias` },
  recurrent: { label: 'Recorrentes', tone: 'green', hint: () => 'Mais de uma compra' },
  frequent: { label: 'Frequentes', tone: 'green', hint: (s) => `${s.frequent_min_orders}+ pedidos, a cada ${s.frequent_max_gap_days} dias ou menos` },
  vip: { label: 'VIP', tone: 'orange', hint: () => 'Em alguma categoria VIP' },
  at_risk: { label: 'Em risco', tone: 'amber', hint: (s) => `Sem pedir há ${s.at_risk_factor}× o intervalo de costume` },
  inactive: { label: 'Inativos', tone: 'red', hint: (s) => `Sem pedir há ${s.inactive_days}+ dias` },
  high_ticket: { label: 'Alto ticket', tone: 'stone', hint: (s) => (s.high_ticket_min ? `Ticket médio a partir de ${s.high_ticket_min}` : 'Top 20% em ticket médio') },
}
export const SEGMENT_ORDER: Segment[] = ['new', 'recurrent', 'frequent', 'vip', 'high_ticket', 'at_risk', 'inactive']

/** Valor de corte do alto ticket: configurado, ou automático (20% maiores tickets médios) com 10+ clientes recorrentes. */
export function highTicketThreshold(rows: CrmCustomerRow[], s: CrmSettings): number | null {
  if (s.high_ticket_min) return s.high_ticket_min
  const tickets = rows.filter((r) => r.orders_count >= 2).map((r) => Number(r.total_spent) / r.orders_count).sort((a, b) => a - b)
  if (tickets.length < 10) return null
  return Math.round(tickets[Math.min(tickets.length - 1, Math.floor(tickets.length * 0.8))] * 100) / 100
}

const days = (from: string | null, now: number) => (from ? Math.max(0, Math.floor((now - new Date(from).getTime()) / DAY)) : null)

export function classify(r: CrmCustomerRow, s: CrmSettings, now: number, highTicket: number | null): CrmCustomer {
  const n = r.orders_count
  const total = Number(r.total_spent)
  const daysSince = n > 0 ? days(r.last_order_at, now) : null
  const daysAsCustomer = n > 0 ? days(r.first_order_at, now) : null
  const avgGap = n >= 2 && r.first_order_at && r.last_order_at
    ? Math.round(((new Date(r.last_order_at).getTime() - new Date(r.first_order_at).getTime()) / DAY / (n - 1)) * 10) / 10 : null
  const avgTicket = n > 0 ? Math.round((total / n) * 100) / 100 : null
  const inactive = n > 0 && daysSince !== null && daysSince >= s.inactive_days
  const active = n > 0 && !inactive
  const seg: Segment[] = []
  if (n === 1 && daysAsCustomer !== null && daysAsCustomer < s.new_days) seg.push('new')
  if (n >= 2) seg.push('recurrent')
  if (active && n >= s.frequent_min_orders && avgGap !== null && avgGap <= s.frequent_max_gap_days) seg.push('frequent')
  let tierIndex = -1
  s.vip_tiers.forEach((t, i) => {
    if (n >= t.min_orders && total >= t.min_spent
      && (t.max_avg_gap_days === null || (avgGap !== null && avgGap <= t.max_avg_gap_days))
      && (t.min_days_customer === null || (daysAsCustomer !== null && daysAsCustomer >= t.min_days_customer))) tierIndex = i
  })
  if (tierIndex >= 0) seg.push('vip')
  if (highTicket !== null && n >= 2 && avgTicket !== null && avgTicket >= highTicket) seg.push('high_ticket')
  // em risco: precisa de histórico (3+ pedidos = 2+ intervalos) para saber o "costume"
  if (active && n >= 3 && avgGap !== null && daysSince !== null && daysSince >= Math.max(7, Math.max(avgGap, 1) * s.at_risk_factor)) seg.push('at_risk')
  if (inactive) seg.push('inactive')
  return { ...r, total_spent: total, segments: seg, tier: tierIndex >= 0 ? s.vip_tiers[tierIndex].name : null, tierIndex,
    daysSince, daysAsCustomer, avgGap, avgTicket, active }
}

export function classifyAll(rows: CrmCustomerRow[], s: CrmSettings, now: number): { customers: CrmCustomer[]; highTicket: number | null } {
  const highTicket = highTicketThreshold(rows, s)
  return { customers: rows.map((r) => classify(r, s, now, highTicket)), highTicket }
}

// ---------------------------------------------------------------- duplicados
/** Cadastros com o mesmo telefone na prática (mesmo DDD + 8 últimos dígitos). */
export function duplicateGroups<T extends { id: string; phone: string }>(rows: T[]): T[][] {
  const by = new Map<string, T[]>()
  for (const r of rows) { const k = phoneKey(r.phone); if (k) by.set(k, [...(by.get(k) ?? []), r]) }
  return [...by.values()].filter((g) => g.length > 1)
}

// ---------------------------------------------------------------- recuperação
/** Maior período de recuperação já alcançado (ex.: 47 dias com [15,30,45,60,90] → 45). */
export function recoveryBucket(daysSince: number | null, windows: number[]): number | null {
  if (daysSince === null) return null
  let b: number | null = null
  for (const w of [...windows].sort((a, c) => a - c)) if (daysSince >= w) b = w
  return b
}

// ---------------------------------------------------------------- aniversariantes
export type BirthdayRange = 'day' | 'week' | 'month'
/** Dias até o próximo aniversário (0 = hoje). 29/02 conta em 28/02 nos anos não bissextos. */
export function daysUntilBirthday(birth: string, today: string): number {
  const [, bm, bd] = birth.split('-').map(Number)
  const [ty] = today.split('-').map(Number)
  const at = (y: number) => {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
    const d = bm === 2 && bd === 29 && !leap ? 28 : bd
    return Date.UTC(y, bm - 1, d)
  }
  const t = Date.parse(today + 'T00:00:00Z')
  let next = at(ty)
  if (next < t) next = at(ty + 1)
  return Math.round((next - t) / DAY)
}
export function isBirthdayIn(birth: string | null, today: string, range: BirthdayRange): boolean {
  if (!birth) return false
  if (range === 'month') return birth.slice(5, 7) === today.slice(5, 7)
  const d = daysUntilBirthday(birth, today)
  return range === 'day' ? d === 0 : d <= 6
}

// ---------------------------------------------------------------- mensagens
export const VARIABLES = ['nome_cliente', 'nome_loja', 'ultimo_pedido', 'cupom', 'link_loja'] as const
export type MessageVars = Record<(typeof VARIABLES)[number], string>
export const VARIABLE_HELP: Record<(typeof VARIABLES)[number], string> = {
  nome_cliente: 'Primeiro nome do cliente', nome_loja: 'Nome da loja', ultimo_pedido: 'Data do último pedido',
  cupom: 'Código do cupom da campanha', link_loja: 'Link da sua loja',
}
/** Variáveis desconhecidas no texto (ex.: {{nome}}), para avisar antes de salvar. */
export function unknownVariables(tpl: string): string[] {
  const out = new Set<string>()
  for (const m of tpl.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) if (!(VARIABLES as readonly string[]).includes(m[1])) out.add(m[1])
  return [...out]
}
export function renderMessage(tpl: string, vars: Partial<MessageVars>): string {
  return tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, k: string) => ((VARIABLES as readonly string[]).includes(k) ? (vars[k as keyof MessageVars] ?? '') : all))
    .replace(/[ \t]+\n/g, '\n').trim()
}
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? ''
export function messageVars(c: { name: string; last_order_at: string | null }, store: { name: string; link: string }, coupon?: string | null,
  timeZone = 'America/Sao_Paulo'): MessageVars {
  return {
    nome_cliente: firstName(c.name), nome_loja: store.name, link_loja: store.link, cupom: coupon ?? '',
    ultimo_pedido: c.last_order_at ? new Date(c.last_order_at).toLocaleDateString('pt-BR', { timeZone }) : '',
  }
}

// ---------------------------------------------------------------- campanhas
export type Audience = 'all' | 'new' | 'recurrent' | 'frequent' | 'vip' | 'inactive' | 'at_risk' | 'high_ticket' | 'birthday' | 'product' | 'recovery'
export interface AudienceParams { tier?: string | null; range?: BirthdayRange; product_id?: string | null; product_name?: string | null; min_days?: number; customer_ids?: string[] }
export const AUDIENCES: Record<Audience, string> = {
  all: 'Todos os clientes com pedido', new: 'Clientes novos', recurrent: 'Clientes recorrentes', frequent: 'Clientes frequentes',
  vip: 'Clientes VIP', inactive: 'Clientes inativos', at_risk: 'Clientes em risco', high_ticket: 'Clientes de alto ticket',
  birthday: 'Aniversariantes', product: 'Quem comprou um produto', recovery: 'Sem comprar há X dias',
}
export function audienceLabel(a: Audience, p: AudienceParams): string {
  if (a === 'vip' && p.tier) return `Clientes VIP · ${p.tier}`
  if (a === 'birthday') return `Aniversariantes ${p.range === 'day' ? 'do dia' : p.range === 'week' ? 'dos próximos 7 dias' : 'do mês'}`
  if (a === 'product') return `Quem comprou ${p.product_name ?? 'o produto'}`
  if (a === 'recovery') return `Sem comprar há ${p.min_days ?? 30}+ dias${p.customer_ids?.length ? ` · ${p.customer_ids.length} selecionado(s)` : ''}`
  return AUDIENCES[a] + (p.customer_ids?.length ? ` · ${p.customer_ids.length} selecionado(s)` : '')
}
export function audienceOf(a: Audience, p: AudienceParams, list: CrmCustomer[], ctx: { today: string; productBuyers?: Set<string> }): CrmCustomer[] {
  if (p.customer_ids?.length) { const ids = new Set(p.customer_ids); list = list.filter((c) => ids.has(c.id)) }
  switch (a) {
    case 'all': return list.filter((c) => c.orders_count > 0)
    case 'vip': return list.filter((c) => c.segments.includes('vip') && (!p.tier || c.tier === p.tier))
    case 'birthday': return list.filter((c) => isBirthdayIn(c.birth_date, ctx.today, p.range ?? 'month'))
    case 'product': return list.filter((c) => ctx.productBuyers?.has(c.id))
    case 'recovery': return list.filter((c) => c.daysSince !== null && c.daysSince >= (p.min_days ?? 30))
    default: return list.filter((c) => c.segments.includes(a))
  }
}
/** Quem pode receber mensagem de marketing: autorizou (LGPD) e tem WhatsApp válido. */
export function contactable(c: { consent: boolean; phone: string }): 'ok' | 'no_consent' | 'invalid_phone' {
  if (!c.consent) return 'no_consent'
  const d = normalizePhone(c.phone)
  const ok = d.startsWith('55') ? /^55[1-9][1-9](9\d{8}|[2-8]\d{7})$/.test(d) : /^[1-9]\d{11,14}$/.test(d)
  return ok ? 'ok' : 'invalid_phone'
}

// ---------------------------------------------------------------- indicadores (base atual)
export interface Snapshot {
  total: number; withOrders: number; active: number; inactive: number; vip: number; atRisk: number
  repurchaseRate: number | null; avgGap: number | null; totalValue: number; avgPerCustomer: number | null; avgTicket: number | null
}
export function snapshot(list: CrmCustomer[], total = list.length): Snapshot {
  const buyers = list.filter((c) => c.orders_count > 0)
  const gaps = buyers.map((c) => c.avgGap).filter((g): g is number => g !== null)
  const value = buyers.reduce((s, c) => s + c.total_spent, 0)
  const orders = buyers.reduce((s, c) => s + c.orders_count, 0)
  return {
    total, withOrders: buyers.length, active: buyers.filter((c) => c.active).length, inactive: buyers.filter((c) => c.segments.includes('inactive')).length,
    vip: list.filter((c) => c.segments.includes('vip')).length, atRisk: list.filter((c) => c.segments.includes('at_risk')).length,
    repurchaseRate: buyers.length ? buyers.filter((c) => c.orders_count >= 2).length / buyers.length : null,
    avgGap: gaps.length ? Math.round((gaps.reduce((s, g) => s + g, 0) / gaps.length) * 10) / 10 : null,
    totalValue: Math.round(value * 100) / 100,
    avgPerCustomer: buyers.length ? Math.round((value / buyers.length) * 100) / 100 : null,
    avgTicket: orders ? Math.round((value / orders) * 100) / 100 : null,
  }
}
export function revenueBySegment(list: CrmCustomer[]): { segment: Segment; customers: number; total: number }[] {
  return SEGMENT_ORDER.map((segment) => {
    const g = list.filter((c) => c.segments.includes(segment))
    return { segment, customers: g.length, total: Math.round(g.reduce((s, c) => s + c.total_spent, 0) * 100) / 100 }
  })
}

// ---------------------------------------------------------------- períodos
export type PeriodPreset = 'today' | '7d' | '30d' | '90d' | 'custom'
export const PERIODS: Record<PeriodPreset, string> = { today: 'Hoje', '7d': 'Últimos 7 dias', '30d': 'Últimos 30 dias', '90d': 'Últimos 90 dias', custom: 'Personalizado' }
/** Intervalo [from, to) em UTC, com dias inteiros no fuso da loja (hoje conta inteiro). */
export function periodRange(p: PeriodPreset, tz: string, now = Date.now(), custom?: { from: string; to: string }): { from: string; to: string } | null {
  const today = todayIn(tz, now)
  const start = (d: string) => new Date(zonedToUtc(d, '00:00', tz)).toISOString()
  if (p === 'custom') {
    if (!custom?.from || !custom?.to || custom.from > custom.to) return null
    if ((Date.parse(custom.to) - Date.parse(custom.from)) / DAY > 365) return null
    return { from: start(custom.from), to: start(addDays(custom.to, 1)) }
  }
  const back = { today: 0, '7d': 6, '30d': 29, '90d': 89 }[p]
  return { from: start(addDays(today, -back)), to: start(addDays(today, 1)) }
}
export const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 1000) / 10}%`.replace('.', ','))
export function variation(cur: number, prev: number): number | null { return prev > 0 ? (cur - prev) / prev : null }

// ---------------------------------------------------------------- CSV
/** CSV para Excel em português (;), com BOM e proteção contra fórmulas em células (=, +, -, @). */
export function toCsv(head: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
}
