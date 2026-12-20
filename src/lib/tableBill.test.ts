import { describe, expect, it } from 'vitest'
import { billEventText, billHtml, changeFor, equalPartsPaid, groupedItems, isPaid, itemsShare, methodLabel, nextEqualShare, openItems,
  parseMoney, paymentIssue, reasonIssue, splitEqual, type Bill, type BillItem, type BillPayment } from './tableBill'

const item = (p: Partial<BillItem>): BillItem => ({ id: 'i', round: 1, name: 'Chopp', quantity: 1, total: 12, notes: null, addons: null,
  round_paid: false, paid_quantity: 0, ...p })
const pay = (p: Partial<BillPayment>): BillPayment => ({ id: 'p', amount: 10, method: 'pix', tendered: null, change: 0, split_kind: 'amount',
  split_parts: null, status: 'paid', created_at: '2026-12-20T23:00:00Z', refunded_at: null, refund_reason: null, by: 'Gerente Paulo', ...p })
const bill = (p: Partial<Bill> = {}): Bill => ({ session_id: 's', status: 'open', label: 'Comanda 07', kind: 'tab', customer_name: 'Ana',
  guests: 3, opened_at: '2026-12-20T22:00:00Z', closed_at: null, timezone: 'America/Sao_Paulo', store_name: 'Bar <Teste>',
  subtotal: 54, discount: 5.4, discount_reason: 'Cliente fiel', service_pct: 10, service_fee: 4.86, service_custom: false, total: 53.46,
  paid: 0, paid_rounds: 0, balance: 53.46, rounds: 2, close_reason: null, pending_kitchen: false,
  settings: { service_fee_enabled: true, service_fee_pct: 10 }, payment_methods: ['pix', 'cash'], can_manage: true,
  items: [item({ id: 'a', quantity: 2, total: 24 }), item({ id: 'b', name: 'Porção', total: 30 })], payments: [], ...p })

describe('Conta: valores digitados', () => {
  it('aceita vírgula, ponto e R$', () => {
    expect(parseMoney('12,50')).toBe(12.5)
    expect(parseMoney('R$ 1.234,56')).toBe(1234.56)
    expect(parseMoney('17.82')).toBe(17.82)
    expect(parseMoney('10')).toBe(10)
  })
  it('recusa texto e mais de 2 casas', () => {
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
    expect(parseMoney('1,234')).toBeNull()
  })
})

describe('Conta: divisão igual ao centavo', () => {
  it('53,46 por 3 = 17,82 cada; 10 por 3 = 3,34 + 3,33 + 3,33', () => {
    expect(splitEqual(53.46, 3)).toEqual([17.82, 17.82, 17.82])
    expect(splitEqual(10, 3)).toEqual([3.34, 3.33, 3.33])
    expect(splitEqual(10, 3).reduce((s, v) => s + v, 0)).toBeCloseTo(10, 10)
    expect(splitEqual(10, 0)).toEqual([])
  })
  it('próxima parte divide o saldo pelas partes que faltam', () => {
    expect(nextEqualShare(10, 3, 0)).toBe(3.34)
    expect(nextEqualShare(6.66, 3, 1)).toBe(3.33)
    expect(nextEqualShare(3.33, 3, 2)).toBe(3.33)
    expect(nextEqualShare(5, 3, 5)).toBe(5)
  })
  it('conta só as partes iguais pagas com o mesmo número de partes (estornadas não contam)', () => {
    const ps = [pay({ split_kind: 'equal', split_parts: 3 }), pay({ split_kind: 'equal', split_parts: 3, status: 'refunded' }),
      pay({ split_kind: 'equal', split_parts: 2 }), pay({})]
    expect(equalPartsPaid(ps, 3)).toBe(1)
    expect(equalPartsPaid(null, 3)).toBe(0)
  })
})

describe('Conta: divisão por itens', () => {
  it('itens em aberto descontam o que já foi pago e as rodadas pagas fora', () => {
    const b = bill({ items: [item({ id: 'a', quantity: 2, total: 24, paid_quantity: 1 }), item({ id: 'b', total: 30, paid_quantity: 1 }),
      item({ id: 'c', total: 8, round_paid: true })] })
    expect(openItems(b).map((i) => [i.id, i.left])).toEqual([['a', 1]])
  })
  it('prévia com a proporção de desconto e taxa: porção 30 → 29,70; nunca acima do saldo', () => {
    expect(itemsShare(bill(), { b: 1 })).toBe(29.7)
    expect(itemsShare(bill(), { a: 1 })).toBe(11.88)
    expect(itemsShare(bill({ balance: 5 }), { b: 1 })).toBe(5)
    expect(itemsShare(bill(), {})).toBe(0)
  })
})

describe('Conta: dinheiro, validações e situação', () => {
  it('troco', () => {
    expect(changeFor(10, 5.94)).toBe(4.06)
    expect(changeFor(5.94, 5.94)).toBe(0)
    expect(changeFor(5, 5.94)).toBeNull()
    expect(changeFor(null, 5)).toBe(0)
  })
  it('pagamento: forma, valor e saldo', () => {
    expect(paymentIssue(10, 53.46, '')).toMatch(/forma/)
    expect(paymentIssue(null, 53.46, 'pix')).toMatch(/valor/)
    expect(paymentIssue(53.47, 53.46, 'pix')).toMatch(/maior que o saldo/)
    expect(paymentIssue(53.46, 53.46, 'pix')).toBeNull()
  })
  it('motivo obrigatório (3 a 200 letras)', () => {
    expect(reasonIssue(' ab ')).toMatch(/motivo/)
    expect(reasonIssue('x'.repeat(201))).toMatch(/longo/)
    expect(reasonIssue('Cliente fiel')).toBeNull()
  })
  it('quitada com saldo zero (ou centavo negativo de arredondamento)', () => {
    expect(isPaid({ balance: 0 })).toBe(true)
    expect(isPaid({ balance: 0.001 })).toBe(true)
    expect(isPaid({ balance: 0.01 })).toBe(false)
  })
  it('rótulo das formas, com "várias formas"', () => {
    expect(methodLabel('multiple')).toBe('Várias formas')
    expect(methodLabel('pix')).toBe('Pix')
    expect(methodLabel('tab')).toBe('Na conta da mesa')
  })
})

describe('Conta: linha do tempo', () => {
  const fmt = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
  it('pagamentos, estorno, desconto, taxa e fechamento com saldo', () => {
    expect(billEventText('payment_added', { amount: 17.82, method: 'pix', split: 'equal', parts: 3 }, fmt)).toBe('Pagamento R$ 17,82 · Pix · divisão por 3')
    expect(billEventText('payment_added', { amount: 5.94, method: 'cash', change: 4.06 }, fmt)).toBe('Pagamento R$ 5,94 · Dinheiro · troco R$ 4,06')
    expect(billEventText('payment_refunded', { amount: 29.7, method: 'credit_card', reason: 'Cartão recusado' }, fmt)).toBe('Pagamento estornado R$ 29,70 · Cartão de crédito · Cartão recusado')
    expect(billEventText('discount_set', { amount: 5.4, reason: 'Cliente fiel' }, fmt)).toBe('Desconto R$ 5,40 · Cliente fiel')
    expect(billEventText('discount_set', { amount: 0 }, fmt)).toBe('Desconto removido')
    expect(billEventText('service_fee_set', { pct: 0, amount: 0 }, fmt)).toBe('Taxa de serviço retirada')
    expect(billEventText('service_fee_set', { pct: 12.5, amount: 6 }, fmt)).toBe('Taxa de serviço 12,5% · R$ 6,00')
    expect(billEventText('force_closed', { balance: 12, reason: 'Cliente saiu' }, fmt)).toBe('Fechada com saldo de R$ 12,00 · Cliente saiu')
    expect(billEventText('opened', {}, fmt)).toBeNull()
  })
})

describe('Impressão: pré-conta, fechamento e comprovante (80 mm e 58 mm)', () => {
  const at = new Date('2026-12-20T23:30:00Z')
  it('agrupa itens iguais e mostra adicionais', () => {
    expect(groupedItems([item({ id: '1' }), item({ id: '2', quantity: 2, total: 24 }), item({ id: '3', addons: [{ name: 'Limão' }], total: 14 })]))
      .toEqual([{ name: 'Chopp', quantity: 3, total: 36 }, { name: 'Chopp (+ Limão)', quantity: 1, total: 14 }])
  })
  it('pré-conta 80 mm: itens, desconto, taxa opcional, total, divisão por pessoa e aviso de não fiscal', () => {
    const h = billHtml('prebill', bill(), { paper: '80mm', printedAt: at })
    expect(h).toContain('PRÉ-CONTA')
    expect(h).toContain('size:80mm')
    expect(h).toContain('2x Chopp')
    expect(h).toContain('Desconto (Cliente fiel)')
    expect(h).toContain('Taxa de serviço 10%')
    expect(h).toContain('R$ 53,46')
    expect(h).toContain('Dividido por 3')
    expect(h).toContain('R$ 17,82 cada')
    expect(h).toContain('A taxa de serviço é opcional.')
    expect(h).toContain('Não é documento fiscal')
    expect(h).toContain('Bar &lt;Teste&gt;')
    expect(h).not.toContain('<Teste>')
  })
  it('pré-conta com pagamento parcial mostra o que falta', () => {
    const h = billHtml('prebill', bill({ paid: 17.82, balance: 35.64, guests: 1 }), { paper: '58mm', printedAt: at })
    expect(h).toContain('size:58mm')
    expect(h).toContain('A PAGAR')
    expect(h).toContain('R$ 35,64')
    expect(h).not.toContain('Dividido por')
  })
  it('fechamento: pagamentos ativos, troco, total pago e motivo quando fecha com saldo', () => {
    const b = bill({ status: 'closed', closed_at: '2026-12-21T01:00:00Z', paid: 23.76, balance: 29.7, close_reason: 'Cliente saiu',
      payments: [pay({ amount: 17.82 }), pay({ amount: 5.94, method: 'cash', tendered: 10, change: 4.06 }), pay({ amount: 29.7, method: 'credit_card', status: 'refunded' })] })
    const h = billHtml('closing', b, { paper: '80mm', printedAt: at })
    expect(h).toContain('FECHAMENTO DA CONTA')
    expect(h).toContain('Dinheiro (troco R$ 4,06)')
    expect(h).not.toContain('Cartão de crédito')
    expect(h).toContain('Total pago')
    expect(h).toContain('Saldo não recebido')
    expect(h).toContain('Motivo: Cliente saiu')
  })
  it('comprovante: valor, forma, troco, divisão, quem recebeu e saldo; estornado aparece marcado', () => {
    const p = pay({ amount: 5.94, method: 'cash', tendered: 10, change: 4.06, split_kind: 'equal', split_parts: 3 })
    const h = billHtml('receipt', bill({ paid: 5.94, balance: 47.52 }), { paper: '58mm', printedAt: at, payment: p })
    expect(h).toContain('COMPROVANTE DE PAGAMENTO')
    expect(h).toContain('Valor pago')
    expect(h).toContain('Troco')
    expect(h).toContain('3 partes iguais')
    expect(h).toContain('Gerente Paulo')
    expect(h).toContain('R$ 47,52')
    expect(h).not.toContain('2x Chopp')
    expect(billHtml('receipt', bill(), { paper: '80mm', payment: pay({ status: 'refunded' }) })).toContain('ESTORNADO')
  })
  it('horário no fuso da loja', () => {
    expect(billHtml('prebill', bill(), { paper: '80mm', printedAt: at })).toContain('20/12/2026, 20:30')
  })
})
