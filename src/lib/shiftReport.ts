// Resumo operacional do dia/turno e fechamento de caixa — regras puras, sem banco e sem IA.
// Os dados vêm dos pedidos que o usuário já pode ler (RLS); o servidor continua sendo a fonte de verdade.
// Regras (as mesmas dos relatórios do painel):
//  - "Vendas" = soma do total dos pedidos NÃO cancelados criados na janela (data/hora no fuso da loja);
//  - cancelados ficam à parte (quantidade, valor e motivo);
//  - pagamento: "pago" = payment_status 'paid'; "a receber" = 'unpaid'; "estornado" = 'refunded';
//  - dinheiro esperado no caixa = pedidos em dinheiro marcados como pagos (o troco sai do fundo de troco).
import { BASE_CSS, changeDue, escapeHtml, fmtMoney, PAYMENT, paperCss, type Paper } from './ticket'

export interface ShiftOrder { id?: string; number: number; status: string; fulfillment: string; source?: string | null
  payment_method: string; payment_status: string; total: number | string; subtotal: number | string
  discount: number | string; delivery_fee: number | string; change_for: number | string | null
  customer_name: string; created_at: string; cancel_reason?: string | null }

export interface ShiftRange { start: string; end: string } // 'HH:MM' no fuso da loja; fim <= início = dia seguinte

const num = (v: number | string | null | undefined) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const FINISHED = ['delivered', 'cancelled']

/** Diferença (ms) entre o relógio do fuso e o UTC num instante. */
export function tzOffsetMs(utcMs: number, timeZone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(utcMs / 1000) * 1000
}

/** Instante UTC de uma data/hora de parede no fuso da loja. */
export function zonedToUtc(date: string, hhmm: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi] = hhmm.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, h, mi)
  const first = guess - tzOffsetMs(guess, timeZone)
  return guess - tzOffsetMs(first, timeZone) // segunda passada acerta viradas de horário de verão
}

/** Data de hoje ('YYYY-MM-DD') no fuso da loja. */
export function todayIn(timeZone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
}

/** Do dia 1º do mês até hoje ('YYYY-MM-DD'), no fuso da loja. */
export function monthToDate(timeZone: string, now = Date.now()): { from: string; to: string } {
  const to = todayIn(timeZone, now)
  return { from: `${to.slice(0, 8)}01`, to }
}

export const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Últimos `days` dias até hoje (inclusive), em datas 'YYYY-MM-DD' no fuso da loja. */
export function lastDays(days: number, timeZone: string, now = Date.now()): { from: string; to: string } {
  const to = todayIn(timeZone, now); return { from: addDays(to, -(days - 1)), to }
}

/** Instantes (ISO, UTC) da meia-noite de hoje à meia-noite de amanhã no fuso da loja. */
export function storeTodayRange(timeZone: string, now = Date.now()): { from: string; to: string } {
  const day = todayIn(timeZone, now)
  return { from: new Date(zonedToUtc(day, '00:00', timeZone)).toISOString(), to: new Date(zonedToUtc(addDays(day, 1), '00:00', timeZone)).toISOString() }
}

export const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

/** Janela [de, até) do dia inteiro ou do turno. Turno que termina "antes" de começar vira a madrugada do dia seguinte. */
export function shiftWindow(date: string, timeZone: string, range?: ShiftRange | null): { from: string; to: string; label: string; overnight: boolean } {
  const dd = date.split('-').reverse().join('/')
  if (!range) {
    return { from: new Date(zonedToUtc(date, '00:00', timeZone)).toISOString(), to: new Date(zonedToUtc(addDays(date, 1), '00:00', timeZone)).toISOString(),
      label: `${dd} (dia inteiro)`, overnight: false }
  }
  const overnight = range.end <= range.start
  return { from: new Date(zonedToUtc(date, range.start, timeZone)).toISOString(),
    to: new Date(zonedToUtc(overnight ? addDays(date, 1) : date, range.end, timeZone)).toISOString(),
    label: `${dd}, turno ${range.start}–${range.end}${overnight ? ' (até o dia seguinte)' : ''}`, overnight }
}

export interface PaymentRow { method: string; label: string; orders: number; total: number; paid: number; toReceive: number; refunded: number }
export interface ShiftSummary {
  orders: number; sales: number; avgTicket: number; subtotal: number; discount: number; deliveryFees: number
  cancelled: { count: number; total: number; list: { number: number; total: number; reason: string; customer: string }[] }
  payments: PaymentRow[]; paid: number; toReceive: number; refunded: number
  cashExpected: number; changeOut: number
  fulfillment: { type: string; orders: number; total: number; fees: number }[]
  /** ainda não concluídos (o turno não deveria fechar com eles sem conferir) */
  open: { number: number; status: string; total: number; customer: string }[]
  /** concluídos sem pagamento confirmado: conferir antes de fechar o caixa */
  unpaidDone: { number: number; method: string; total: number; customer: string }[]
  first: string | null; last: string | null
}

const PAY_ORDER = ['pix', 'cash', 'credit_card', 'debit_card', 'meal_voucher']

export function summarize(orders: ShiftOrder[]): ShiftSummary {
  const valid = orders.filter((o) => o.status !== 'cancelled')
  const cancelled = orders.filter((o) => o.status === 'cancelled')
  const sum = (xs: ShiftOrder[], f: (o: ShiftOrder) => number) => r2(xs.reduce((s, o) => s + f(o), 0))
  const sales = sum(valid, (o) => num(o.total))
  const pay = new Map<string, PaymentRow>()
  for (const o of valid) {
    const k = o.payment_method
    const row = pay.get(k) ?? { method: k, label: PAYMENT[k] ?? k, orders: 0, total: 0, paid: 0, toReceive: 0, refunded: 0 }
    const v = num(o.total)
    row.orders++; row.total = r2(row.total + v)
    if (o.payment_status === 'paid') row.paid = r2(row.paid + v)
    else if (o.payment_status === 'refunded') row.refunded = r2(row.refunded + v)
    else row.toReceive = r2(row.toReceive + v)
    pay.set(k, row)
  }
  const rank = (k: string) => { const i = PAY_ORDER.indexOf(k); return i < 0 ? 99 : i }
  const payments = [...pay.values()].sort((a, b) => rank(a.method) - rank(b.method) || b.total - a.total)
  const ful = new Map<string, { type: string; orders: number; total: number; fees: number }>()
  for (const o of valid) {
    const row = ful.get(o.fulfillment) ?? { type: o.fulfillment, orders: 0, total: 0, fees: 0 }
    row.orders++; row.total = r2(row.total + num(o.total)); row.fees = r2(row.fees + num(o.delivery_fee))
    ful.set(o.fulfillment, row)
  }
  const times = orders.map((o) => o.created_at).sort()
  return {
    orders: valid.length, sales, avgTicket: valid.length ? r2(sales / valid.length) : 0,
    subtotal: sum(valid, (o) => num(o.subtotal)), discount: sum(valid, (o) => num(o.discount)), deliveryFees: sum(valid, (o) => num(o.delivery_fee)),
    cancelled: { count: cancelled.length, total: sum(cancelled, (o) => num(o.total)),
      list: cancelled.map((o) => ({ number: o.number, total: num(o.total), reason: o.cancel_reason?.trim() || 'sem motivo informado', customer: o.customer_name })) },
    payments, paid: r2(payments.reduce((s, p) => s + p.paid, 0)), toReceive: r2(payments.reduce((s, p) => s + p.toReceive, 0)),
    refunded: r2(payments.reduce((s, p) => s + p.refunded, 0)),
    cashExpected: pay.get('cash')?.paid ?? 0,
    changeOut: sum(valid, (o) => changeDue(o.payment_method, o.total, o.change_for) ?? 0),
    fulfillment: ['delivery', 'pickup', 'dine_in'].map((k) => ful.get(k)).filter((x): x is NonNullable<typeof x> => !!x),
    open: valid.filter((o) => !FINISHED.includes(o.status)).map((o) => ({ number: o.number, status: o.status, total: num(o.total), customer: o.customer_name })),
    unpaidDone: valid.filter((o) => o.status === 'delivered' && o.payment_status === 'unpaid')
      .map((o) => ({ number: o.number, method: PAYMENT[o.payment_method] ?? o.payment_method, total: num(o.total), customer: o.customer_name })),
    first: times[0] ?? null, last: times.at(-1) ?? null,
  }
}

const FUL_LABEL: Record<string, string> = { delivery: 'Entrega', pickup: 'Retirada', dine_in: 'No local' }
export const fulfillmentName = (k: string) => FUL_LABEL[k] ?? k

/** Comprovante de fechamento (mesma camada de impressão das comandas: 80/58 mm ou A4). */
export function shiftReportHtml(s: ShiftSummary, opt: { storeName: string; paper: Paper; windowLabel: string; timeZone?: string; printedAt?: Date }): string {
  const e = escapeHtml
  const m = (v: number) => `<span class="n">${e(fmtMoney(v))}</span>`
  const row = (a: string, b: string, cls = '') => `<div class="row${cls ? ' ' + cls : ''}"><span>${a}</span><span>${b}</span></div>`
  const when = (opt.printedAt ?? new Date()).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: opt.timeZone })
  const body = [
    `<p class="c b l">${e(opt.storeName)}</p>`,
    `<p class="c xl">FECHAMENTO</p>`,
    `<p class="c">${e(opt.windowLabel)}</p>`,
    '<div class="hr"></div>',
    row('Pedidos válidos', e(s.orders)), row('Vendas', m(s.sales), 'b l'), row('Ticket médio', m(s.avgTicket)),
    row('Subtotal dos itens', m(s.subtotal)),
    s.discount > 0 ? row('Descontos', `- ${m(s.discount)}`) : '',
    s.deliveryFees > 0 ? row('Taxas de entrega', m(s.deliveryFees)) : '',
    row('Cancelados', `${e(s.cancelled.count)} · ${m(s.cancelled.total)}`),
    '<div class="hr"></div>', '<p class="b">PAGAMENTOS</p>',
    ...s.payments.map((p) => `<div class="it">${row(`${e(p.label)} (${e(p.orders)})`, m(p.total), 'b')}` +
      `<p class="sub">pago ${m(p.paid)} · a receber ${m(p.toReceive)}${p.refunded ? ` · estornado ${m(p.refunded)}` : ''}</p></div>`),
    s.payments.length ? '' : '<p>Nenhum pedido na janela.</p>',
    row('Total pago', m(s.paid), 'b'), row('Total a receber', m(s.toReceive), 'b'),
    s.refunded ? row('Estornado', m(s.refunded)) : '',
    '<div class="hr"></div>',
    row('Dinheiro pago (caixa)', m(s.cashExpected), 'b'),
    s.changeOut > 0 ? row('Troco levado em entregas', m(s.changeOut)) : '',
    s.fulfillment.length ? '<div class="hr"></div><p class="b">MODALIDADE</p>' : '',
    ...s.fulfillment.map((f) => row(`${e(fulfillmentName(f.type))} (${e(f.orders)})`, m(f.total))),
    s.open.length || s.unpaidDone.length ? '<div class="hr"></div><p class="b">CONFERIR ANTES DE FECHAR</p>' : '',
    s.open.length ? `<p>Em andamento: ${s.open.map((o) => `#${e(o.number)}`).join(', ')}</p>` : '',
    s.unpaidDone.length ? `<p>Concluídos sem pagamento: ${s.unpaidDone.map((o) => `#${e(o.number)} (${e(o.method)})`).join(', ')}</p>` : '',
    s.cancelled.count ? '<div class="hr"></div><p class="b">CANCELADOS</p>' + s.cancelled.list.map((c) => `<p>#${e(c.number)} ${m(c.total)} - ${e(c.reason)}</p>`).join('') : '',
    '<div class="hr"></div>',
    '<p>Conferido por: ____________________</p>',
    `<p class="c">Impresso em ${e(when)} - ORDENA</p>`,
  ].join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fechamento</title>` +
    `<style>${BASE_CSS}${paperCss(opt.paper)}</style></head><body><div class="copy">${body}</div></body></html>`
}
