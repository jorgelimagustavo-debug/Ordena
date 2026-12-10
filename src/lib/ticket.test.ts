import { describe, expect, it } from 'vitest'
import { addonLines, addPrinted, changeDue, DEFAULT_PRINT, escapeHtml, fmtPhone, telHref, fulfillmentLabel, paperCss, shouldAutoPrint,
  testPageHtml, ticketHtml, type TicketOrder } from './ticket'

const order = (o: Partial<TicketOrder> = {}): TicketOrder => ({
  number: 42, created_at: '2026-12-10T21:35:00Z', fulfillment: 'delivery', source: 'storefront',
  customer_name: 'Ana Souza', customer_phone: '5541999990000',
  address: { street: 'Rua das Flores', number: '120', complement: 'Apto 3', neighborhood: 'Centro', reference: 'Ao lado da farmácia' },
  subtotal: 118, discount: 10, delivery_fee: 9, total: 117, coupon_code: 'BEMVINDO', payment_method: 'cash', payment_status: 'pending',
  change_for: 150, notes: 'Tocar o interfone 2x',
  order_items: [
    { name: 'Pizza Calabresa', quantity: 2, total: 110, notes: 'sem cebola', addons: [{ id: 'a1', name: 'Grande (8 fatias)', price: 55 }, { id: 'a2', name: 'Catupiry', price: 8 }] },
    { name: 'Refrigerante lata', quantity: 1, total: 8, notes: null, addons: [] },
  ], ...o,
})
const text = (html: string) => html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const opts = { storeName: 'Pizzaria Teste', paper: '80mm' as const, timeZone: 'America/Sao_Paulo', printedAt: new Date('2026-12-10T21:40:00Z'),
  addonGroups: { a1: 'Tamanho', a2: 'Borda' } }

describe('comanda: regras', () => {
  it('padrão: automático ao confirmar, 80 mm, 1 via', () => {
    expect(DEFAULT_PRINT).toEqual({ auto_print_on_confirm: true, paper: '80mm', copies: 1 })
  })
  it('impressão automática só na confirmação e com a opção ligada', () => {
    expect(shouldAutoPrint({ auto_print_on_confirm: true }, 'pending', 'confirmed')).toBe(true)
    expect(shouldAutoPrint({ auto_print_on_confirm: false }, 'pending', 'confirmed')).toBe(false)
    expect(shouldAutoPrint({ auto_print_on_confirm: true }, 'confirmed', 'preparing')).toBe(false)
    expect(shouldAutoPrint({ auto_print_on_confirm: true }, 'pending', 'cancelled')).toBe(false)
  })
  it('modalidade: entrega, retirada, balcão e mesa', () => {
    expect(fulfillmentLabel('delivery')).toBe('ENTREGA')
    expect(fulfillmentLabel('pickup', 'storefront')).toBe('RETIRADA')
    expect(fulfillmentLabel('pickup', 'manual')).toBe('BALCÃO / RETIRADA')
    expect(fulfillmentLabel('dine_in', 'manual')).toBe('BALCÃO / MESA')
  })
  it('adicionais por grupo; sem grupo conhecido vira lista', () => {
    expect(addonLines([{ id: 'a1', name: 'Grande' }, { id: 'a2', name: 'Catupiry' }, { id: 'a3', name: 'Cheddar' }], { a1: 'Tamanho', a2: 'Borda', a3: 'Borda' }))
      .toEqual(['Tamanho: Grande', 'Borda: Catupiry, Cheddar'])
    expect(addonLines([{ id: 'x', name: 'Bacon' }, { name: 'Ovo' }], {})).toEqual(['+ Bacon, Ovo'])
    expect(addonLines(null)).toEqual([])
  })
  it('troco a levar só em dinheiro e acima do total', () => {
    expect(changeDue('cash', 117, 150)).toBe(33)
    expect(changeDue('cash', '54.00', '100')).toBe(46)
    expect(changeDue('cash', 117, 117)).toBeNull()
    expect(changeDue('pix', 117, 150)).toBeNull()
    expect(changeDue('cash', 117, null)).toBeNull()
  })
  it('telefone legível', () => {
    expect(fmtPhone('5541999990000')).toBe('(41) 99999-0000')
    expect(fmtPhone('4133334444')).toBe('(41) 3333-4444')
    expect(fmtPhone('')).toBe('')
  })

  it('link de ligação com DDI correto', () => {
    expect(telHref('5541999990000')).toBe('tel:+5541999990000')
    expect(telHref('(41) 99999-0000')).toBe('tel:+5541999990000')
    expect(telHref('4133334444')).toBe('tel:+554133334444')
    expect(telHref(null)).toBe('')
  })
  it('reimpressão: lista sem repetição e limitada', () => {
    expect(addPrinted(['a', 'b'], 'b')).toEqual(['b', 'a'])
    expect(addPrinted(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b'])
  })
})

describe('comanda: conteúdo', () => {
  const html = ticketHtml(order(), opts)
  const t = text(html)
  it('cabeçalho: loja, número, data/hora e modalidade', () => {
    expect(t).toContain('Pizzaria Teste')
    expect(t).toContain('PEDIDO #42')
    expect(t).toContain('10/12/2026, 18:35')
    expect(t).toContain('ENTREGA')
    expect(t).not.toContain('REIMPRESSÃO')
  })
  it('cliente, telefone, endereço e referência', () => {
    expect(t).toContain('Cliente: Ana Souza')
    expect(t).toContain('Tel: (41) 99999-0000')
    expect(t).toContain('Endereço: Rua das Flores, 120 - Apto 3 - Centro')
    expect(t).toContain('Ref.: Ao lado da farmácia')
  })
  it('itens com quantidade, tamanho, adicionais e observação', () => {
    expect(t).toContain('2x Pizza Calabresa R$ 110,00')
    expect(t).toContain('Tamanho: Grande (8 fatias)')
    expect(t).toContain('Borda: Catupiry')
    expect(t).toContain('Obs: sem cebola')
    expect(t).toContain('1x Refrigerante lata R$ 8,00')
    expect(t).toContain('OBS. DO PEDIDO: Tocar o interfone 2x')
  })
  it('totais, pagamento e troco', () => {
    expect(t).toContain('Desconto (BEMVINDO) - R$ 10,00')
    expect(t).toContain('Taxa de entrega R$ 9,00')
    expect(t).toContain('TOTAL R$ 117,00')
    expect(t).toContain('Pagamento: Dinheiro (a receber)')
    expect(t).toContain('Troco para R$ 150,00 - levar R$ 33,00')
  })
  it('retirada paga no Pix: sem endereço, taxa nem troco', () => {
    const r = text(ticketHtml(order({ fulfillment: 'pickup', payment_method: 'pix', payment_status: 'paid', change_for: null, discount: 0 }), opts))
    expect(r).toContain('RETIRADA')
    expect(r).not.toContain('Endereço')
    expect(r).not.toContain('Taxa de entrega')
    expect(r).not.toContain('Troco')
    expect(r).not.toContain('Desconto')
    expect(r).toContain('Pagamento: Pix (PAGO)')
  })
  it('reimpressão marcada e vias repetidas (máx. 3)', () => {
    expect(text(ticketHtml(order(), { ...opts, reprint: true }))).toContain('*** REIMPRESSÃO ***')
    expect(ticketHtml(order(), { ...opts, copies: 2 }).match(/PEDIDO #42/g)).toHaveLength(2)
    expect(ticketHtml(order(), { ...opts, copies: 9 }).match(/PEDIDO #42/g)).toHaveLength(3)
  })
  it('texto do cliente é escapado (sem HTML injetado)', () => {
    const h = ticketHtml(order({ customer_name: '<img src=x onerror=alert(1)>', notes: '</style><script>x()</script>' }), opts)
    expect(h).not.toContain('<img src=x')
    expect(h).not.toContain('<script>')
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;')
  })
})

describe('comanda: papel', () => {
  it('80 mm padrão, 58 mm e A4', () => {
    expect(paperCss('80mm')).toContain('size:80mm')
    expect(paperCss('80mm')).toContain('width:72mm')
    expect(paperCss('58mm')).toContain('size:58mm')
    expect(paperCss('58mm')).toContain('width:50mm')
    expect(paperCss('a4')).toContain('size:A4')
    expect(ticketHtml(order(), { ...opts, paper: '58mm' })).toContain('size:58mm')
  })
  it('página de teste não inventa pedido', () => {
    const t = text(testPageHtml('Pizzaria Teste', '58mm'))
    expect(t).toContain('TESTE DE IMPRESSÃO')
    expect(t).toContain('Bobina térmica 58 mm')
    expect(t).not.toContain('PEDIDO #')
  })
})
