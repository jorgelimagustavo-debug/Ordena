import { describe, expect, it } from 'vitest'
import { addDays, lastDays, monthToDate, storeTodayRange, shiftReportHtml, shiftWindow, summarize, todayIn, tzOffsetMs, validTime, zonedToUtc, type ShiftOrder } from './shiftReport'

const SP = 'America/Sao_Paulo'

describe('janela do dia/turno no fuso da loja', () => {
  it('São Paulo é UTC-3', () => {
    expect(tzOffsetMs(Date.parse('2026-12-10T15:00:00Z'), SP)).toBe(-3 * 3600000)
    expect(new Date(zonedToUtc('2026-12-10', '00:00', SP)).toISOString()).toBe('2026-12-10T03:00:00.000Z')
  })
  it('dia inteiro: meia-noite a meia-noite local', () => {
    expect(shiftWindow('2026-12-10', SP)).toMatchObject({ from: '2026-12-10T03:00:00.000Z', to: '2026-12-11T03:00:00.000Z', label: '10/12/2026 (dia inteiro)' })
  })
  it('turno que vira a noite termina no dia seguinte', () => {
    const w = shiftWindow('2026-12-10', SP, { start: '18:00', end: '02:00' })
    expect(w).toMatchObject({ from: '2026-12-10T21:00:00.000Z', to: '2026-12-11T05:00:00.000Z', overnight: true })
    expect(w.label).toBe('10/12/2026, turno 18:00–02:00 (até o dia seguinte)')
  })
  it('turno no mesmo dia', () => {
    expect(shiftWindow('2026-12-10', SP, { start: '11:00', end: '15:30' })).toMatchObject({ from: '2026-12-10T14:00:00.000Z', to: '2026-12-10T18:30:00.000Z', overnight: false })
  })
  it('outros fusos (Manaus UTC-4, Lisboa no inverno UTC+0)', () => {
    expect(shiftWindow('2026-12-10', 'America/Manaus').from).toBe('2026-12-10T04:00:00.000Z')
    expect(shiftWindow('2026-12-10', 'Europe/Lisbon').from).toBe('2026-12-10T00:00:00.000Z')
  })
  it('horário de verão (Nova York, 08/03/2026): o dia tem 23 h', () => {
    const w = shiftWindow('2026-03-08', 'America/New_York')
    expect((Date.parse(w.to) - Date.parse(w.from)) / 3600000).toBe(23)
  })
  it('"hoje" no fuso da loja, não do aparelho', () => {
    expect(todayIn(SP, Date.parse('2026-12-11T02:30:00Z'))).toBe('2026-12-10')
    expect(todayIn(SP, Date.parse('2026-12-11T03:30:00Z'))).toBe('2026-12-11')
  })
  it('utilitários', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(validTime('18:00')).toBe(true); expect(validTime('24:00')).toBe(false); expect(validTime('9:00')).toBe(false)
  })
})

const base = { fulfillment: 'pickup', source: 'storefront', subtotal: 0, discount: 0, delivery_fee: 0, change_for: null, customer_name: 'C', created_at: '2026-12-10T22:00:00Z' }
const o = (x: Partial<ShiftOrder> & Pick<ShiftOrder, 'number' | 'total' | 'status' | 'payment_method' | 'payment_status'>): ShiftOrder =>
  ({ ...base, subtotal: x.total, ...x }) as ShiftOrder
const ORDERS: ShiftOrder[] = [
  o({ number: 1, total: 129, subtotal: 122, delivery_fee: 7, fulfillment: 'delivery', status: 'delivered', payment_method: 'cash', payment_status: 'paid', change_for: 150 }),
  o({ number: 2, total: 18, status: 'delivered', payment_method: 'pix', payment_status: 'unpaid' }),
  o({ number: 3, total: 50, subtotal: 55, discount: 5, status: 'preparing', payment_method: 'pix', payment_status: 'paid' }),
  o({ number: 4, total: 40, status: 'cancelled', payment_method: 'cash', payment_status: 'unpaid', cancel_reason: 'Cliente desistiu' }),
  o({ number: 5, total: 30, status: 'delivered', payment_method: 'credit_card', payment_status: 'refunded', fulfillment: 'dine_in' }),
  o({ number: 6, total: 12.1, status: 'cancelled', payment_method: 'pix', payment_status: 'unpaid', cancel_reason: '  ' }),
]

describe('resumo do turno', () => {
  const s = summarize(ORDERS)
  it('vendas e ticket só com pedidos não cancelados (mesma regra dos relatórios)', () => {
    expect(s.orders).toBe(4)
    expect(s.sales).toBe(227)
    expect(s.avgTicket).toBe(56.75)
    expect(s.subtotal).toBe(225); expect(s.discount).toBe(5); expect(s.deliveryFees).toBe(7)
  })
  it('cancelados à parte, com motivo', () => {
    expect(s.cancelled).toMatchObject({ count: 2, total: 52.1 })
    expect(s.cancelled.list.map((c) => c.reason)).toEqual(['Cliente desistiu', 'sem motivo informado'])
  })
  it('pagamentos por forma: pago, a receber e estornado', () => {
    expect(s.payments.map((p) => [p.method, p.orders, p.total, p.paid, p.toReceive, p.refunded])).toEqual([
      ['pix', 2, 68, 50, 18, 0], ['cash', 1, 129, 129, 0, 0], ['credit_card', 1, 30, 0, 0, 30]])
    expect([s.paid, s.toReceive, s.refunded]).toEqual([179, 18, 30])
    expect(s.paid + s.toReceive + s.refunded).toBe(s.sales)
  })
  it('caixa: dinheiro pago e troco levado', () => {
    expect(s.cashExpected).toBe(129)
    expect(s.changeOut).toBe(21)
  })
  it('modalidades e pendências antes de fechar', () => {
    expect(s.fulfillment.map((f) => [f.type, f.orders, f.total, f.fees])).toEqual([['delivery', 1, 129, 7], ['pickup', 2, 68, 0], ['dine_in', 1, 30, 0]])
    expect(s.open.map((x) => x.number)).toEqual([3])
    expect(s.unpaidDone.map((x) => [x.number, x.method])).toEqual([[2, 'Pix']])
  })
  it('janela vazia', () => {
    const z = summarize([])
    expect(z).toMatchObject({ orders: 0, sales: 0, avgTicket: 0, paid: 0, toReceive: 0, cashExpected: 0, first: null })
    expect(z.payments).toEqual([])
  })
  it('centavos sem erro de ponto flutuante', () => {
    const z = summarize([0.1, 0.2, 0.3].map((t, i) => o({ number: i, total: t, status: 'delivered', payment_method: 'pix', payment_status: 'paid' })))
    expect(z.sales).toBe(0.6); expect(z.paid).toBe(0.6)
  })
})

describe('comprovante de fechamento', () => {
  const s = summarize(ORDERS)
  const html = shiftReportHtml(s, { storeName: 'Loja <QA>', paper: '80mm', windowLabel: '10/12/2026 (dia inteiro)', timeZone: SP, printedAt: new Date('2026-12-11T02:00:00Z') })
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  it('traz vendas, pagamentos, caixa, pendências e cancelados', () => {
    expect(text).toContain('FECHAMENTO')
    expect(text).toContain('Vendas R$ 227,00')
    expect(text).toMatch(/Pix \(2\) R\$ 68,00 pago R\$ 50,00 · a receber R\$ 18,00/)
    expect(text).toContain('Dinheiro pago (caixa) R$ 129,00')
    expect(text).toContain('Troco levado em entregas R$ 21,00')
    expect(text).toContain('Em andamento: #3')
    expect(text).toContain('Concluídos sem pagamento: #2 (Pix)')
    expect(text).toContain('#4 R$ 40,00 - Cliente desistiu')
    expect(text).toContain('Impresso em 10/12/2026, 23:00')
  })
  it('escapa o nome da loja e respeita o papel', () => {
    expect(html).toContain('Loja &lt;QA&gt;')
    expect(html).toContain('size:80mm')
    expect(shiftReportHtml(s, { storeName: 'L', paper: 'a4', windowLabel: 'x' })).toContain('size:A4')
  })
})

describe('monthToDate (período padrão do Financeiro)', () => {
  const sp = 'America/Sao_Paulo'
  it('do dia 1º até hoje no fuso da loja', () => {
    expect(monthToDate(sp, Date.UTC(2026, 11, 20, 15))).toEqual({ from: '2026-12-01', to: '2026-12-20' })
  })
  it('virada do dia às 22h em Brasília (01h UTC): continua o dia da loja', () => {
    expect(monthToDate(sp, Date.UTC(2026, 11, 21, 1))).toEqual({ from: '2026-12-01', to: '2026-12-20' })
  })
  it('virada do mês e do ano: 31/12 22h em Brasília ainda é dezembro; meia-noite já é janeiro', () => {
    expect(monthToDate(sp, Date.UTC(2027, 0, 1, 1))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthToDate(sp, Date.UTC(2027, 0, 1, 3))).toEqual({ from: '2027-01-01', to: '2027-01-01' })
    expect(monthToDate('UTC', Date.UTC(2027, 0, 1, 1))).toEqual({ from: '2027-01-01', to: '2027-01-01' })
  })
  it('dia 1º no fuso da loja', () => {
    expect(monthToDate(sp, Date.UTC(2026, 10, 1, 3, 30))).toEqual({ from: '2026-11-01', to: '2026-11-01' })
  })
})

describe('lastDays (período padrão dos Relatórios)', () => {
  const sp = 'America/Sao_Paulo'
  it('últimos 30 dias até hoje no fuso da loja', () => {
    expect(lastDays(30, sp, Date.UTC(2026, 11, 20, 15))).toEqual({ from: '2026-11-21', to: '2026-12-20' })
  })
  it('virada do dia às 22h em Brasília (01h UTC): o "até" continua o dia da loja', () => {
    expect(lastDays(30, sp, Date.UTC(2026, 11, 21, 1))).toEqual({ from: '2026-11-21', to: '2026-12-20' })
    expect(lastDays(30, 'UTC', Date.UTC(2026, 11, 21, 1))).toEqual({ from: '2026-11-22', to: '2026-12-21' })
  })
  it('virada do ano: 31/12 22h em Brasília ainda é 31/12; meia-noite já é 2027', () => {
    expect(lastDays(30, sp, Date.UTC(2027, 0, 1, 1))).toEqual({ from: '2026-12-02', to: '2026-12-31' })
    expect(lastDays(30, sp, Date.UTC(2027, 0, 1, 3))).toEqual({ from: '2026-12-03', to: '2027-01-01' })
  })
  it('1 dia é só hoje', () => {
    expect(lastDays(1, sp, Date.UTC(2026, 2, 1, 2))).toEqual({ from: '2026-02-28', to: '2026-02-28' })
  })
})

describe('storeTodayRange (Concluídas hoje e resumo do Despacho)', () => {
  const sp = 'America/Sao_Paulo'
  it('meia-noite a meia-noite de Brasília, em UTC', () => {
    expect(storeTodayRange(sp, Date.UTC(2026, 11, 20, 15))).toEqual({ from: '2026-12-20T03:00:00.000Z', to: '2026-12-21T03:00:00.000Z' })
  })
  it('virada do dia: às 22h em Brasília (01h UTC) ainda é o dia da loja', () => {
    expect(storeTodayRange(sp, Date.UTC(2026, 11, 21, 1))).toEqual({ from: '2026-12-20T03:00:00.000Z', to: '2026-12-21T03:00:00.000Z' })
    // no relógio UTC seria outro dia, e as saídas das 20h de Brasília ficariam de fora
    expect(storeTodayRange('UTC', Date.UTC(2026, 11, 21, 1)).from).toBe('2026-12-21T00:00:00.000Z')
  })
  it('virada de mês e ano', () => {
    expect(storeTodayRange(sp, Date.UTC(2027, 0, 1, 2, 59))).toEqual({ from: '2026-12-31T03:00:00.000Z', to: '2027-01-01T03:00:00.000Z' })
    expect(storeTodayRange(sp, Date.UTC(2027, 0, 1, 3))).toEqual({ from: '2027-01-01T03:00:00.000Z', to: '2027-01-02T03:00:00.000Z' })
  })
})
