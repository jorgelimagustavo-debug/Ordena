// Conta da comanda (ORDENA Comandas, fase 2): regras puras da tela de pagamento e os modelos de
// impressão térmica (pré-conta, fechamento e comprovante, 80 mm e 58 mm). O servidor (0044) é quem
// calcula e valida tudo; aqui só ficam sugestões de valor e a montagem do papel.
import { BASE_CSS, escapeHtml, fmtMoney, paperCss, type Paper } from './ticket'
import { paymentLabel } from './format'

export interface BillItem {
  id: string; round: number; name: string; quantity: number; total: number; notes: string | null
  addons: { name: string }[] | null; round_paid: boolean; paid_quantity: number
}
export interface BillPayment {
  id: string; amount: number; method: string; tendered: number | null; change: number; split_kind: SplitKind
  split_parts: number | null; status: 'paid' | 'refunded'; created_at: string; refunded_at: string | null
  refund_reason: string | null; by: string | null
}
export type SplitKind = 'full' | 'equal' | 'items' | 'amount'
export interface Bill {
  session_id: string; status: 'open' | 'closed' | 'cancelled'; label: string; kind: 'table' | 'tab'
  customer_name: string | null; guests: number | null; opened_at: string; closed_at: string | null
  timezone: string | null; store_name: string
  subtotal: number; discount: number; discount_reason: string | null; service_pct: number; service_fee: number
  service_custom: boolean; total: number; paid: number; paid_rounds: number; balance: number; rounds: number
  close_reason: string | null; pending_kitchen: boolean
  settings: { service_fee_enabled: boolean; service_fee_pct: number }
  payment_methods: string[] | null; can_manage: boolean; items: BillItem[]; payments: BillPayment[] | null
}

const cents = (v: number) => Math.round(v * 100)
export const round2 = (v: number) => cents(v) / 100

/** "12,50", "12.50", "R$ 1.234,56" → número (ou null se não for valor). */
export function parseMoney(s: string): number | null {
  const t = s.replace(/[R$\s]/g, '')
  if (!t) return null
  // vírgula é sempre a casa decimal (pontos antes dela são milhar); sem vírgula, o ponto pode ser decimal
  const norm = t.includes(',') ? (/^[\d.]+,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : '') : t
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null
  return round2(Number(norm))
}

/** Divide em partes iguais, ao centavo; os centavos que sobram vão para as primeiras partes. */
export function splitEqual(total: number, parts: number): number[] {
  if (!Number.isInteger(parts) || parts < 1) return []
  const c = cents(total), base = Math.floor(c / parts), rest = c - base * parts
  return Array.from({ length: parts }, (_, i) => (base + (i < rest ? 1 : 0)) / 100)
}

/** Próxima parte da divisão igual: saldo dividido pelas partes que ainda faltam pagar. */
export function nextEqualShare(balance: number, parts: number, paidParts: number): number {
  const left = Math.max(parts - paidParts, 1)
  return splitEqual(balance, left)[0] ?? 0
}

/** Quantas partes iguais (com o mesmo número de partes) já foram pagas e não estornadas. */
export function equalPartsPaid(payments: BillPayment[] | null, parts: number): number {
  return (payments ?? []).filter((p) => p.status === 'paid' && p.split_kind === 'equal' && p.split_parts === parts).length
}

/** Itens ainda em aberto para a divisão por itens (rodada não paga fora e quantidade restante). */
export function openItems(bill: Pick<Bill, 'items'>): (BillItem & { left: number })[] {
  return bill.items.filter((i) => !i.round_paid).map((i) => ({ ...i, left: i.quantity - i.paid_quantity })).filter((i) => i.left > 0)
}

/** Prévia do valor dos itens escolhidos com a proporção de desconto e taxa (o servidor confirma). */
export function itemsShare(bill: Pick<Bill, 'items' | 'subtotal' | 'total' | 'balance'>, picked: Record<string, number>): number {
  const value = bill.items.reduce((s, i) => s + (picked[i.id] ? (i.total * picked[i.id]) / i.quantity : 0), 0)
  const factor = bill.subtotal > 0 ? bill.total / bill.subtotal : 1
  return Math.min(round2(value * factor), round2(bill.balance))
}

/** Troco no dinheiro (null quando o recebido é menor que o valor). */
export function changeFor(tendered: number | null, amount: number): number | null {
  if (tendered == null) return 0
  return tendered + 0.0001 < amount ? null : round2(tendered - amount)
}

export function paymentIssue(amount: number | null, balance: number, method: string): string | null {
  if (!method) return 'Escolha a forma de pagamento.'
  if (amount == null || amount <= 0) return 'Informe o valor do pagamento.'
  if (cents(amount) > cents(balance)) return `O valor é maior que o saldo (${fmtMoney(balance)}).`
  return null
}

export const reasonIssue = (s: string) => (s.trim().length < 3 ? 'Informe o motivo (pelo menos 3 letras).' : s.trim().length > 200 ? 'Motivo muito longo.' : null)

export const isPaid = (b: Pick<Bill, 'balance'>) => cents(b.balance) <= 0

export const SPLIT_LABEL: Record<SplitKind, string> = { full: 'Saldo total', equal: 'Divisão igual', items: 'Por itens', amount: 'Valor livre' }

export const methodLabel = (k: string | null | undefined) => (k === 'multiple' ? 'Várias formas' : paymentLabel(k))

/** Texto das linhas novas da linha do tempo (fase 2). */
export function billEventText(kind: string, d: Record<string, unknown>, fmt: (v: number) => string): string | null {
  switch (kind) {
    case 'payment_added': return `Pagamento ${fmt(Number(d.amount))} · ${methodLabel(String(d.method ?? ''))}${d.split === 'equal' && d.parts ? ` · divisão por ${d.parts}` : d.split === 'items' ? ' · por itens' : ''}${d.change ? ` · troco ${fmt(Number(d.change))}` : ''}`
    case 'payment_refunded': return `Pagamento estornado ${fmt(Number(d.amount))} · ${methodLabel(String(d.method ?? ''))}${d.reason ? ` · ${d.reason}` : ''}`
    case 'discount_set': return Number(d.amount) > 0 ? `Desconto ${fmt(Number(d.amount))}${d.reason ? ` · ${d.reason}` : ''}` : 'Desconto removido'
    case 'service_fee_set': return Number(d.pct) > 0 ? `Taxa de serviço ${String(d.pct).replace('.', ',')}% · ${fmt(Number(d.amount))}` : 'Taxa de serviço retirada'
    case 'force_closed': return `Fechada com saldo de ${fmt(Number(d.balance))}${d.reason ? ` · ${d.reason}` : ''}`
    default: return null
  }
}

// ---------------------------------------------------------------- impressão térmica

export type BillDoc = 'prebill' | 'closing' | 'receipt'
export interface BillPrintOptions { paper: Paper; printedAt?: Date; timeZone?: string; payment?: BillPayment }

const fmtWhen = (d: Date | string, tz?: string) =>
  new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) })
const pct = (v: number) => `${String(round2(v)).replace('.', ',')}%`
const row = (l: string, r: string, cls = '') => `<div class="row${cls ? ` ${cls}` : ''}"><span>${escapeHtml(l)}</span><span>${escapeHtml(r)}</span></div>`

/** Quantidades agrupadas por produto (mesmo nome e mesmo preço unitário) para a pré-conta. */
export function groupedItems(items: BillItem[]): { name: string; quantity: number; total: number }[] {
  const m = new Map<string, { name: string; quantity: number; total: number }>()
  for (const i of items) {
    const unit = round2(i.total / i.quantity)
    const extra = (i.addons ?? []).map((a) => a.name).join(', ')
    const name = extra ? `${i.name} (+ ${extra})` : i.name
    const key = `${name}|${unit}`
    const cur = m.get(key) ?? { name, quantity: 0, total: 0 }
    cur.quantity += i.quantity; cur.total = round2(cur.total + i.total)
    m.set(key, cur)
  }
  return [...m.values()]
}

function totalsBlock(b: Bill): string {
  return [
    row('Consumo', fmtMoney(b.subtotal)),
    b.discount > 0 ? row(`Desconto${b.discount_reason ? ` (${b.discount_reason})` : ''}`, `- ${fmtMoney(b.discount)}`) : '',
    b.service_fee > 0 ? row(`Taxa de serviço ${pct(b.service_pct)}`, fmtMoney(b.service_fee)) : '',
    row('TOTAL', fmtMoney(b.total), 'b l'),
  ].join('')
}

export function billHtml(doc: BillDoc, b: Bill, opt: BillPrintOptions): string {
  const tz = opt.timeZone ?? b.timezone ?? undefined
  const title = doc === 'prebill' ? 'PRÉ-CONTA' : doc === 'closing' ? 'FECHAMENTO DA CONTA' : 'COMPROVANTE DE PAGAMENTO'
  const head = `<div class="c b l">${escapeHtml(b.store_name)}</div><div class="mode">${title}</div>` +
    `<div class="c xl">${escapeHtml(b.label)}</div>` +
    (b.customer_name ? `<div class="c">${escapeHtml(b.customer_name)}</div>` : '') +
    `<div class="c">${b.guests ? `${b.guests} ${b.guests > 1 ? 'pessoas' : 'pessoa'} · ` : ''}aberta ${escapeHtml(fmtWhen(b.opened_at, tz))}</div><div class="hr"></div>`
  let body = ''
  if (doc === 'receipt' && opt.payment) {
    const p = opt.payment
    body = row('Valor pago', fmtMoney(p.amount), 'b l') + row('Forma', methodLabel(p.method)) +
      (p.tendered != null ? row('Recebido', fmtMoney(p.tendered)) + row('Troco', fmtMoney(p.change)) : '') +
      (p.split_kind === 'equal' && p.split_parts ? row('Divisão', `${p.split_parts} partes iguais`) : p.split_kind === 'items' ? row('Divisão', 'por itens') : '') +
      row('Data', fmtWhen(p.created_at, tz)) + (p.by ? row('Recebido por', p.by) : '') +
      (p.status === 'refunded' ? `<div class="mode">ESTORNADO</div>` : '') +
      `<div class="hr"></div>${row('Total da conta', fmtMoney(b.total))}${row('Pago até agora', fmtMoney(b.paid))}${row('Saldo restante', fmtMoney(Math.max(b.balance, 0)), 'b')}`
  } else {
    body = groupedItems(b.items).map((i) => row(`${i.quantity}x ${i.name}`, fmtMoney(i.total))).join('') + '<div class="hr"></div>' + totalsBlock(b)
    if (doc === 'prebill') {
      if (b.paid > 0) body += row('Já pago', `- ${fmtMoney(b.paid)}`) + row('A PAGAR', fmtMoney(Math.max(b.balance, 0)), 'b l')
      const n = b.guests && b.guests > 1 ? b.guests : 0
      if (n) body += `<div class="hr"></div>${row(`Dividido por ${n}`, `${fmtMoney(splitEqual(Math.max(b.balance, 0), n)[0] ?? 0)} cada`)}`
      if (b.service_fee > 0) body += `<div class="c">A taxa de serviço é opcional.</div>`
    } else {
      const pays = (b.payments ?? []).filter((p) => p.status === 'paid')
      if (pays.length) body += '<div class="hr"></div>' + pays.map((p) => row(`${methodLabel(p.method)}${p.change ? ` (troco ${fmtMoney(p.change)})` : ''}`, fmtMoney(p.amount))).join('')
      body += row('Total pago', fmtMoney(b.paid), 'b')
      if (b.balance > 0.004) body += row('Saldo não recebido', fmtMoney(b.balance), 'b')
      if (b.close_reason) body += `<div>Motivo: ${escapeHtml(b.close_reason)}</div>`
      if (b.closed_at) body += row('Fechada', fmtWhen(b.closed_at, tz))
    }
  }
  const foot = `<div class="hr"></div><div class="c">Não é documento fiscal</div><div class="c">Impresso ${escapeHtml(fmtWhen(opt.printedAt ?? new Date(), tz))}</div>`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title} · ${escapeHtml(b.label)}</title>` +
    `<style>${BASE_CSS}${paperCss(opt.paper)}</style></head>` +
    `<body>${head}${body}${foot}</body></html>`
}
