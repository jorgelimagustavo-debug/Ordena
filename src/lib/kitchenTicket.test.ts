import { describe, expect, it } from 'vitest'
import { kitchenEventText, kitchenTicketHtml, pendingRounds, placeLabel, printedText, printedToast, servedText, type KitchenPrint, type RoundState } from './kitchenTicket'
import { eventText } from './tables'

const round = (n: number, over: Partial<KitchenPrint['rounds'][number]> = {}): KitchenPrint['rounds'][number] => ({
  order_id: `o${n}`, number: 100 + n, status: 'confirmed', created_at: '2026-12-20T17:30:00Z', round: n, notes: null,
  launched_by: 'Garçom Téo', reprint: false,
  items: [{ name: 'Burger', quantity: 2, notes: 'sem cebola', addons: [{ id: 'a1', name: 'Bacon' }] }], ...over })
const print = (over: Partial<KitchenPrint> = {}): KitchenPrint => ({
  session_id: 's1', table: { label: 'Mesa 4', kind: 'table', tab_number: null, name: null }, customer_first_name: 'Ana', guests: 3,
  responsible: 'Garçom Téo', printed_by: 'Garçom Téo', printed_at: '2026-12-20T17:31:00Z', timezone: 'America/Sao_Paulo',
  rounds: [round(3)], ...over })
const state = (over: Partial<RoundState> = {}): RoundState => ({ order_id: 'o1', round: 1, status: 'confirmed', printed_at: null, printed_by: null,
  print_kind: null, kitchen_pending: false, served_at: null, served_by: null, served_note: null, ...over })
const hhmm = (iso: string) => iso.slice(11, 16)

describe('ticket de cozinha', () => {
  it('destaca a mesa, o número da rodada, o pedido e o responsável', () => {
    const h = kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm' })
    expect(h).toContain('<div class="mode xl">MESA 4</div>')
    expect(h).toContain('RODADA 3 · Pedido #103')
    expect(h).toContain('Atendimento: Garçom Téo')
    expect(h).toContain('Cliente: Ana')
    expect(h).toContain('Pessoas: 3')
    expect(h).toContain('COZINHA')
    expect(h).toContain('14:31') // fuso da loja (17:31 UTC)
  })
  it('mostra quem lançou só quando não é o responsável', () => {
    expect(kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm' })).not.toContain('Lançada por')
    expect(kitchenTicketHtml(print({ rounds: [round(1, { launched_by: 'Atendente Rui' })] }), { storeName: 'Bar', paper: '80mm' })).toContain('Lançada por: Atendente Rui')
  })
  it('itens com quantidade, adicionais (com grupo) e observação; sem preço', () => {
    const h = kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm', addonGroups: { a1: 'Extras' } })
    expect(h).toContain('2x Burger')
    expect(h).toContain('Extras: Bacon')
    expect(h).toContain('OBS: sem cebola')
    expect(h).not.toMatch(/R\$/)
  })
  it('um bloco por rodada e por cópia (cada bloco corta numa página)', () => {
    const h = kitchenTicketHtml(print({ rounds: [round(1), round(2)] }), { storeName: 'Bar', paper: '58mm', copies: 2 })
    expect(h.match(/class="copy"/g)).toHaveLength(4)
    expect(h).toContain('size:58mm')
    expect(kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm', copies: 9 }).match(/class="copy"/g)).toHaveLength(3)
  })
  it('80 mm e 58 mm', () => {
    expect(kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm' })).toContain('size:80mm')
    expect(kitchenTicketHtml(print(), { storeName: 'Bar', paper: '58mm' })).toContain('width:50mm')
  })
  it('reimpressão aparece em destaque', () => {
    expect(kitchenTicketHtml(print({ rounds: [round(1, { reprint: true })] }), { storeName: 'Bar', paper: '80mm' })).toContain('*** REIMPRESSÃO ***')
    expect(kitchenTicketHtml(print(), { storeName: 'Bar', paper: '80mm' })).not.toContain('REIMPRESSÃO')
  })
  it('comanda numerada e sem cliente', () => {
    const h = kitchenTicketHtml(print({ table: { label: 'Comanda 07', kind: 'tab', tab_number: 7, name: 'Aniversário' }, customer_first_name: null, guests: null }),
      { storeName: 'Bar', paper: '80mm' })
    expect(h).toContain('COMANDA 07')
    expect(h).toContain('Aniversário')
    expect(h).not.toContain('Cliente:')
    expect(placeLabel({ table: null })).toBe('COMANDA')
  })
  it('escapa todo texto digitado', () => {
    const h = kitchenTicketHtml(print({ rounds: [round(1, { notes: '<b>x</b>', items: [{ name: '<script>', quantity: 1, notes: '"a"', addons: null }] })] }),
      { storeName: '<Bar>', paper: '80mm' })
    expect(h).not.toContain('<script>')
    expect(h).toContain('&lt;script&gt;')
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(h).toContain('&lt;Bar&gt;')
  })
})

describe('situação das rodadas', () => {
  it('pendentes de impressão', () => {
    expect(pendingRounds([state({ kitchen_pending: true }), state({ order_id: 'o2' })]).map((s) => s.order_id)).toEqual(['o1'])
    expect(pendingRounds(null)).toEqual([])
  })
  it('texto da impressão', () => {
    expect(printedText(state({ printed_at: '2026-12-20T17:31:00Z', printed_by: 'Téo', print_kind: 'printed' }), hhmm)).toBe('Impressa às 17:31 · Téo')
    expect(printedText(state({ kitchen_pending: true }), hhmm)).toBe('Ainda não impressa para a cozinha')
    expect(printedText(state({ print_kind: 'moved', printed_at: '2026-12-20T17:31:00Z' }), hhmm)).toBe('Já impressa na comanda de origem')
    expect(printedText(state(), hhmm)).toBeNull()
    expect(printedText(undefined, hhmm)).toBeNull()
  })
  it('texto da entrega', () => {
    expect(servedText(state({ served_at: '2026-12-20T18:02:00Z', served_by: 'Téo' }), hhmm)).toBe('Entregue ao cliente às 18:02 · Téo')
    expect(servedText(state({ served_at: '2026-12-20T18:02:00Z', served_by: 'Lia', served_note: 'Conta da mesa fechada' }), hhmm)).toBe('Entregue no fechamento da conta às 18:02 · Lia')
    expect(servedText(state(), hhmm)).toBeNull()
  })
})

describe('linha do tempo e avisos', () => {
  const fmt = (v: number) => `R$ ${v}`
  it('entrega e impressão', () => {
    expect(kitchenEventText('round_served', { round: 2, number: 57 })).toBe('Rodada 2 (#57) entregue ao cliente')
    expect(kitchenEventText('kitchen_printed', { rounds: [1, 2], reprint: false })).toBe('Rodadas 1 e 2 impressas para a cozinha')
    expect(kitchenEventText('kitchen_printed', { rounds: [3], reprint: false })).toBe('Rodada 3 impressa para a cozinha')
    expect(kitchenEventText('kitchen_printed', { rounds: [1], reprint: true })).toBe('Rodada 1 reimpressa para a cozinha')
    expect(kitchenEventText('kitchen_printed', { rounds: [1, 2, 3], reprint: true })).toBe('Rodadas 1, 2 e 3 reimpressas para a cozinha')
    expect(kitchenEventText('opened', {})).toBeNull()
  })
  it('eventText da comanda usa os textos novos', () => {
    expect(eventText({ kind: 'round_served', at: '', data: { round: 1, number: 9 }, by: 'Téo' } as never, fmt)).toBe('Rodada 1 (#9) entregue ao cliente')
    expect(eventText({ kind: 'kitchen_printed', at: '', data: { rounds: [4] }, by: 'Téo' } as never, fmt)).toBe('Rodada 4 impressa para a cozinha')
  })
  it('mensagem depois de imprimir', () => {
    expect(printedToast(print({ rounds: [round(1), round(2)] }))).toBe('Rodadas 1 e 2 de Mesa 4 enviadas para a impressora')
    expect(printedToast(print({ rounds: [round(2, { reprint: true })] }))).toBe('Rodada 2 de Mesa 4 reenviada para a impressora')
  })
})
