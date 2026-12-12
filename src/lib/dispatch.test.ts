import { describe, expect, it } from 'vitest'
import { courierState, dispatchCheckDigit, groupSuggestions, inAgeBucket, minutesSince, runStage, stopPending, dispatchCode, dispatchLink, orderedStops, parseDispatchCode, runNoticeMessage, runSheetHtml, runTotals, stopAddress,
  stopToCollect, type Run, type RunStop } from './dispatch'
import { ticketHtml, type TicketOrder } from './ticket'

describe('código do talão (mesmos vetores do banco)', () => {
  it('dígito Luhn', () => {
    expect(dispatchCheckDigit(7992739871)).toBe(3)
    expect(dispatchCode(1234)).toBe('1234-4')
    expect(dispatchCode(7)).toBe('7-5')
    expect(dispatchCode(100)).toBe('100-8')
  })
  it('aceita com ou sem hífen, com # e espaços', () => {
    for (const v of ['1234-4', '12344', '#1234-4', ' 1234 - 4 ', '#12344']) expect(parseDispatchCode(v)).toBe(1234)
  })
  it('recusa dígito errado, formato estranho e zero', () => {
    for (const v of ['1234-5', '1234', '-4', 'abc', '', null, undefined, '1234--4', '12a4-4', '0-0', '1234567890-1']) expect(parseDispatchCode(v)).toBeNull()
  })
  it('troca de dois dígitos vizinhos é recusada', () => {
    for (const n of [1234, 5678, 90817, 31, 4096]) {
      const s = String(n)
      for (let i = 0; i + 1 < s.length; i++) {
        if (s[i] === s[i + 1]) continue
        const swapped = s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2)
        if (swapped.startsWith('0')) continue
        // dígito do original com o número trocado: Luhn detecta (exceto o par 09/90, limite conhecido do Luhn)
        if ((s[i] + s[i + 1]).match(/^(09|90)$/)) continue
        expect(parseDispatchCode(`${swapped}-${dispatchCheckDigit(n)}`)).toBeNull()
      }
    }
  })
  it('ida e volta de 1 a 99.999; qualquer outro dígito é recusado', () => {
    for (let n = 1; n <= 99999; n++) {
      const c = dispatchCode(n)
      if (parseDispatchCode(c) !== n) throw new Error(`falhou em ${n}`)
      const wrong = `${n}-${(dispatchCheckDigit(n) + 1) % 10}`
      if (parseDispatchCode(wrong) !== null) throw new Error(`aceitou ${wrong}`)
    }
  })
  it('link do QR abre a conferência do entregador da loja', () => {
    expect(dispatchLink('https://ordenaapp.com.br/', 'pizzaria-do-joao', 1234)).toBe('https://ordenaapp.com.br/app/pizzaria-do-joao/minhas-entregas?conferir=1234-4')
  })
})

const stop = (position: number, number: number, o: Partial<RunStop['order']> = {}, s: Partial<RunStop> = {}): RunStop => ({
  delivery_id: `d${number}`, position, status: 'assigned', checked: false, code: dispatchCode(number),
  order: { id: `o${number}`, number, customer_name: `Cliente ${number}`, customer_phone: '41999990000', total: 50, payment_method: 'pix', payment_status: 'pending',
    change_for: null, notes: null, address: { street: 'Rua A', number: String(number), neighborhood: 'Centro', complement: null, reference: null }, ...o }, ...s })

describe('saída: totais e ordem', () => {
  it('ordem da loja (posição), sem reordenar por distância', () => {
    expect(orderedStops([stop(3, 10), stop(1, 30), stop(2, 20)]).map((s) => s.order.number)).toEqual([30, 20, 10])
  })
  it('a cobrar ignora pagos; troco só para dinheiro', () => {
    const t = runTotals([stop(1, 1, { total: 40, payment_method: 'cash', change_for: 50 }), stop(2, 2, { total: 30, payment_status: 'paid' }),
      stop(3, 3, { total: 25.5, payment_method: 'credit_card' }), stop(4, 4, { total: 20, payment_method: 'cash', change_for: null })])
    expect(t).toEqual({ stops: 4, collect: 85.5, cash: 60, change: 10 })
    expect(stopToCollect({ total: 30, payment_status: 'paid' })).toBe(0)
  })
  it('endereço numa linha', () => {
    expect(stopAddress({ street: 'Rua das Flores', number: '120', complement: 'Apto 3', neighborhood: 'Centro' })).toBe('Rua das Flores, 120 - Apto 3 - Centro')
    expect(stopAddress(null)).toBe('')
  })
})

describe('folha da saída', () => {
  const run: Run = { id: 'r1', status: 'dispatched', created_at: '2026-12-12T20:00:00Z', dispatched_at: '2026-12-12T20:10:00Z', closed_at: null,
    stops: [stop(2, 11, { customer_name: '<b>Zé</b>', notes: 'portão <azul>', total: 40, payment_method: 'cash', change_for: 100 }),
      stop(1, 12, { payment_status: 'paid', address: { street: 'Av. Brasil', number: '9', reference: 'perto da praça' } })] }
  const html = runSheetHtml(run, { storeName: 'Pizzaria & Cia', courierName: 'João', paper: '80mm', timeZone: 'America/Sao_Paulo', printedAt: new Date('2026-12-12T20:11:00Z') })
  const text = html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
  it('paradas na ordem da loja, com código, cobrança e troco', () => {
    expect(text.indexOf('1. #12')).toBeLessThan(text.indexOf('2. #11'))
    expect(text).toContain('12-' + dispatchCheckDigit(12))
    expect(text).toContain('Já pago: não cobrar')
    expect(text).toMatch(/Cobrar R\$\s40,00 - Dinheiro/)
    expect(text).toMatch(/levar R\$\s60,00/)
    expect(text).toContain('Ref.: perto da praça')
    expect(text).toMatch(/A cobrar R\$\s40,00/)
    expect(text).toContain('João - 2 paradas')
    expect(text).toContain('sem GPS')
  })
  it('texto do cliente escapado', () => {
    expect(html).not.toContain('<b>Zé</b>')
    expect(html).toContain('&lt;b&gt;Zé&lt;/b&gt;')
    expect(html).toContain('portão &lt;azul&gt;')
    expect(html).toContain('Pizzaria &amp; Cia')
  })
})

describe('aviso pelo WhatsApp depois da saída', () => {
  it('posição na rota, sem horário previsto', () => {
    expect(runNoticeMessage('Ana Souza', 12, 1, 3, 'Pizzaria')).toBe('*Ana*, seu *Pedido #12* da *Pizzaria* acabou de sair para entrega! Você é a próxima parada do entregador. Fique atento ao celular e à campainha/portão. Qualquer coisa, é só chamar por aqui.')
    expect(runNoticeMessage('Bia', 13, 3, 4)).toContain('Você é a 3ª parada de 4 da rota.')
    expect(runNoticeMessage('Caio', 14, 1, 1)).toContain('direto até você')
    expect(runNoticeMessage('*Du*\n_x_', 15, 2, 2, 'Loja *X*')).toMatch(/^\*Du\*, seu \*Pedido #15\* da \*Loja X\*/)
    expect(runNoticeMessage('Ana', 12, 2, 3)).not.toMatch(/minuto|min\b|km|GPS/i)
  })
})

describe('talão: código + QR só na entrega', () => {
  const base: TicketOrder = { number: 1234, created_at: '2026-12-12T20:00:00Z', fulfillment: 'delivery', customer_name: 'Ana', address: { street: 'Rua A', number: '1' },
    subtotal: 10, discount: 0, delivery_fee: 5, total: 15, payment_method: 'pix', change_for: null, notes: null, order_items: [] }
  const link = dispatchLink('https://ordenaapp.com.br', 'loja', 1234)
  const opt = { storeName: 'Loja', paper: '80mm' as const, dispatchLink: link }
  it('entrega: código grande e QR', () => {
    const html = ticketHtml(base, opt)
    expect(html).toContain('CÓDIGO DA SAÍDA')
    expect(html).toContain('1234-4')
    expect(html).toMatch(/<svg [^>]*viewBox="0 0 \d+ \d+"/)
    expect(html).toContain('width:26mm')
  })
  it('58 mm e A4 ajustam o tamanho do QR', () => {
    expect(ticketHtml(base, { ...opt, paper: '58mm' })).toContain('width:22mm')
    expect(ticketHtml(base, { ...opt, paper: 'a4' })).toContain('width:30mm')
  })
  it('retirada, balcão e mesa: sem código nem QR, mesmo se o link vier', () => {
    for (const fulfillment of ['pickup', 'dine_in']) {
      const html = ticketHtml({ ...base, fulfillment }, opt)
      expect(html).not.toContain('CÓDIGO DA SAÍDA')
      expect(html).not.toContain('<svg')
    }
  })
  it('entrega sem link (ex.: reimpressão antiga) segue como antes', () => {
    expect(ticketHtml(base, { storeName: 'Loja', paper: '80mm' })).not.toContain('<svg')
  })
})

describe('Central de Despacho: helpers de exibição', () => {
  const now = new Date('2026-12-12T12:00:00Z')
  it('faixas de horário pelo tempo desde o pedido', () => {
    expect(minutesSince('2026-12-12T11:50:00Z', now)).toBe(10)
    expect(minutesSince('2026-12-12T12:05:00Z', now)).toBe(0)
    expect(inAgeBucket('2026-12-12T11:50:00Z', 'lt15', now)).toBe(true)
    expect(inAgeBucket('2026-12-12T11:40:00Z', '15to30', now)).toBe(true)
    expect(inAgeBucket('2026-12-12T11:20:00Z', 'gt30', now)).toBe(true)
    expect(inAgeBucket('2026-12-12T11:20:00Z', 'lt15', now)).toBe(false)
    expect(inAgeBucket('2020-01-01T00:00:00Z', 'all', now)).toBe(true)
  })
  it('estado do entregador: na rua > avulsa > montando > livre', () => {
    const runs = [
      { id: 'r1', status: 'open' as const, courier_id: 'a', code: 'LOTE-0003' },
      { id: 'r2', status: 'dispatched' as const, courier_id: 'b', code: 'LOTE-0002' },
      { id: 'r3', status: 'partial' as const, courier_id: 'c', code: 'LOTE-0001', pending: 2 },
      { id: 'r4', status: 'open' as const, courier_id: 'b', code: 'LOTE-0004' },
    ]
    const singles = [{ courier_id: 'd', status: 'picked_up', run_id: null }, { courier_id: 'e', status: 'assigned', run_id: null }]
    expect(courierState('a', runs, singles)).toMatchObject({ kind: 'assembling', label: 'Montando LOTE-0003', runId: 'r1' })
    expect(courierState('b', runs, singles)).toMatchObject({ kind: 'out', label: 'Na rua · LOTE-0002' })
    expect(courierState('c', runs, singles)).toMatchObject({ kind: 'free', pending: 2 })
    expect(courierState('d', runs, singles).kind).toBe('single')
    expect(courierState('e', runs, singles).kind).toBe('free')
  })
  it('agrupa por bairro sem acento/caixa e ignora bairros únicos ou vazios', () => {
    const g = groupSuggestions(['Centro', 'centro ', 'Jardim', 'São José', 'Sao jose', 'Sao José', ''], (x) => x)
    expect(g.map((x) => [x.key, x.items.length])).toEqual([['São José', 3], ['Centro', 2]])
  })
  it('estágio e pendência da saída', () => {
    const st = (status: string, checked = true, os = 'out_for_delivery') => ({ delivery_id: status, position: 1, status, checked, code: '1-8',
      order: { id: 'o', number: 1, customer_name: 'A', address: null, total: 10, payment_method: 'pix', change_for: null, status: os } })
    expect(runStage({ status: 'open', stops: [st('assigned', false)] })).toBe('Em montagem')
    expect(runStage({ status: 'open', stops: [st('assigned')] })).toBe('Aguardando despacho')
    expect(runStage({ status: 'dispatched', stops: [st('picked_up')] })).toBe('Despachada')
    expect(runStage({ status: 'dispatched', stops: [st('picked_up'), st('delivered')] })).toBe('Em andamento')
    expect(runStage({ status: 'partial', stops: [] })).toBe('Parcialmente concluída')
    expect(stopPending(st('failed'))).toBe(true)
    expect(stopPending(st('failed', true, 'cancelled'))).toBe(false)
    expect(stopPending(st('delivered'))).toBe(false)
  })
  it('folha impressa mostra o código LOTE', () => {
    const html = runSheetHtml({ id: 'r', status: 'open', created_at: '2026-12-12T12:00:00Z', dispatched_at: null, closed_at: null, stops: [], code: 'LOTE-0007' },
      { storeName: 'Loja', courierName: 'Ana', paper: '80mm' })
    expect(html).toContain('LOTE-0007')
    expect(html).toContain('<title>Saída LOTE-0007 - Ana</title>')
  })
})
