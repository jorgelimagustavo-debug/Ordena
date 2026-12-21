import { describe, expect, it } from 'vitest'
import {
  addressProblemText, checkStopAddress, composeRoutes, googleMapsUrl, isOccurrence, lookupStop, OCCURRENCE_OPTIONS, routeProgressText, routeSummary,
  sameStoreDay, stopOutcome, wazeUrl, type MyDelivery,
} from './courierRoute'
import { dispatchCode, type Run, type RunStop } from './dispatch'

const area = { city: 'Campinas', state: 'SP' }

describe('checkStopAddress: só o endereço cadastrado, validado', () => {
  it('endereço completo: busca com rua, número, bairro, cidade e UF (sem complemento)', () => {
    const c = checkStopAddress({ street: 'Rua das Flores', number: '120', complement: 'Apto 3', neighborhood: 'Centro', reference: 'Ao lado da farmácia' }, area)
    expect(c.ok).toBe(true)
    expect(c.problems).toEqual([])
    expect(c.warnings).toEqual([])
    expect(c.query).toBe('Rua das Flores, 120, Centro, Campinas - SP')
    expect(c.copyText).toBe('Rua das Flores, 120 - Apto 3, Centro, Campinas - SP')
  })
  it('cidade e UF do pedido têm prioridade sobre as da loja', () => {
    expect(checkStopAddress({ street: 'Av. Brasil', number: '9', neighborhood: 'Jardim', city: 'Valinhos', state: 'SP' }, area).query)
      .toBe('Av. Brasil, 9, Jardim, Valinhos - SP')
  })
  it('sem número, sem rua ou rua sem letras: não abre no mapa e diz o que falta', () => {
    const noNum = checkStopAddress({ street: 'Rua A', number: '', neighborhood: 'Centro' }, area)
    expect(noNum.ok).toBe(false)
    expect(addressProblemText(noNum)).toBe('Endereço incompleto: falta o número')
    expect(checkStopAddress({ street: '', number: '10' }, area).problems).toEqual(['falta a rua'])
    expect(checkStopAddress({ street: '123', number: '10' }, area).problems).toEqual(['rua inválida'])
    expect(addressProblemText(checkStopAddress({}, area))).toBe('Endereço incompleto: falta a rua e falta o número')
    expect(checkStopAddress(null, area).ok).toBe(false)
  })
  it('número: aceita 120, 120A, 120-B, 12/14, km 5; recusa texto solto', () => {
    for (const n of ['120', '120A', '120-B', '12/14', 'km 5', '7 b']) expect(checkStopAddress({ street: 'Rua A', number: n, neighborhood: 'C' }, area).ok, n).toBe(true)
    for (const n of ['perto do mercado', 'abc', '?']) expect(checkStopAddress({ street: 'Rua A', number: n, neighborhood: 'C' }, area).problems, n).toEqual(['número inválido'])
  })
  it('s/n é válido, com aviso para conferir a referência', () => {
    for (const n of ['s/n', 'S/N', 'sn', 's.n.', 'sem número', 'sem numero']) {
      const c = checkStopAddress({ street: 'Estrada do Sítio', number: n, neighborhood: 'Rural' }, area)
      expect(c.ok, n).toBe(true)
      expect(c.warnings, n).toContain('Endereço sem número (s/n): confira a referência')
      expect(c.query, n).toBe('Estrada do Sítio, s/n, Rural, Campinas - SP')
    }
  })
  it('sem bairro ou sem cidade: abre no mapa, com aviso', () => {
    const c = checkStopAddress({ street: 'Rua A', number: '1' }, {})
    expect(c.ok).toBe(true)
    expect(c.warnings).toEqual(['Sem bairro no endereço', 'Sem cidade: confira no mapa'])
    expect(c.query).toBe('Rua A, 1')
  })
  it('limpa espaços e caracteres de controle digitados pelo cliente', () => {
    const c = checkStopAddress({ street: '  Rua\n  A\t ', number: ' 10 ', neighborhood: ' Centro\u0000 ' }, area)
    expect(c.query).toBe('Rua A, 10, Centro, Campinas - SP')
  })
})

describe('links de mapas: só o texto do endereço, sem coordenadas', () => {
  const q = 'Rua da Saída, 2, Centro, São Paulo - SP'
  it('Google Maps (URL oficial de busca)', () => {
    const u = new URL(googleMapsUrl(q))
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/search/')
    expect(u.searchParams.get('api')).toBe('1')
    expect(u.searchParams.get('query')).toBe(q)
    expect(googleMapsUrl(q)).toContain('query=Rua%20da%20Sa%C3%ADda%2C%202')
  })
  it('Waze (deep link oficial com navegação)', () => {
    const u = new URL(wazeUrl(q))
    expect(u.origin + u.pathname).toBe('https://waze.com/ul')
    expect(u.searchParams.get('q')).toBe(q)
    expect(u.searchParams.get('navigate')).toBe('yes')
    expect(u.searchParams.has('ll')).toBe(false)
  })
  it('caracteres especiais não quebram o link', () => {
    expect(new URL(wazeUrl('Rua A & B #2?x=1')).searchParams.get('q')).toBe('Rua A & B #2?x=1')
  })
})

const stop = (position: number, number: number, status = 'picked_up', extra: Partial<RunStop> = {}): RunStop => ({
  delivery_id: `d${number}`, position, status, checked: true, code: dispatchCode(number),
  order: { id: `o${number}`, number, customer_name: `Cliente ${number}`, address: { street: 'Rua A', number: String(number) }, total: 30, payment_method: 'pix', change_for: null },
  ...extra })
const runOf = (id: string, status: Run['status'], stops: RunStop[], code = `LOTE-000${id}`): Run =>
  ({ id, status, code, stops, created_at: '2026-12-12T20:00:00Z', dispatched_at: status === 'open' ? null : '2026-12-12T20:10:00Z', closed_at: null })

describe('resumo da rota', () => {
  it('conta entregues, não entregues, canceladas e a entregar; próxima é a 1ª ativa na ordem da loja', () => {
    const s = routeSummary([stop(3, 30), stop(1, 10, 'delivered'), stop(2, 20, 'failed', { occurrence: 'customer_absent' }), stop(4, 40, 'cancelled')])
    expect(s).toMatchObject({ total: 4, delivered: 1, failed: 1, cancelled: 1, active: 1, done: 3 })
    expect(s.next?.order.number).toBe(30)
    expect(routeProgressText(s)).toBe('1 entregue · 1 não entregue · 1 cancelada · 1 a entregar')
    expect(routeProgressText(routeSummary([stop(1, 1, 'delivered'), stop(2, 2, 'delivered')]))).toBe('2 entregues')
    expect(routeSummary([stop(1, 1, 'delivered')]).next).toBeNull()
  })
  it('desfecho da parada com o motivo da ocorrência', () => {
    expect(stopOutcome({ status: 'failed', occurrence: 'wrong_address' })).toBe('Não entregue · Endereço incorreto')
    expect(stopOutcome({ status: 'failed', occurrence: null })).toBe('Não entregue')
    expect(stopOutcome({ status: 'delivered' })).toBe('Entregue')
    expect(stopOutcome({ status: 'assigned' })).toBe('A retirar')
  })
  it('os 4 motivos, na ordem da especificação', () => {
    expect(OCCURRENCE_OPTIONS.map((o) => o.key)).toEqual(['customer_absent', 'wrong_address', 'refused', 'delivery_problem'])
    expect(OCCURRENCE_OPTIONS.map((o) => o.label)).toEqual(['Cliente ausente', 'Endereço incorreto', 'Recusada', 'Problema na entrega'])
    expect(isOccurrence('refused')).toBe(true)
    expect(isOccurrence('gps')).toBe(false)
  })
})

describe('lookupStop: o código/QR leva à parada certa', () => {
  const open = runOf('1', 'open', [stop(1, 101, 'assigned', { checked: false })])
  const street = runOf('2', 'dispatched', [stop(1, 201), stop(2, 202), stop(3, 203, 'delivered')])
  const partial = runOf('3', 'partial', [stop(1, 301, 'assigned'), stop(2, 302, 'failed')])
  const runs = [open, street, partial]
  it('pacote da saída em montagem: conferência (mesmo QR do balcão)', () => {
    expect(lookupStop(dispatchCode(101), runs)).toEqual({ kind: 'check', number: 101 })
  })
  it('pacote da rota na rua: abre a parada', () => {
    const r = lookupStop(dispatchCode(202), runs)
    expect(r.kind).toBe('route')
    if (r.kind === 'route') { expect(r.stop.position).toBe(2); expect(r.run.code).toBe('LOTE-0002') }
  })
  it('parada já entregue e nova tentativa em saída parcial também abrem', () => {
    expect(lookupStop(dispatchCode(203), runs).kind).toBe('route')
    const r = lookupStop(`#${dispatchCode(301)}`, runs)
    expect(r.kind === 'route' && r.run.status === 'partial' && r.stop.status === 'assigned').toBe(true)
  })
  it('entrega avulsa, código de outro entregador e código inválido', () => {
    expect(lookupStop(dispatchCode(555), runs, [{ id: 'x', number: 555 }])).toEqual({ kind: 'single', number: 555, deliveryId: 'x' })
    expect(lookupStop(dispatchCode(999), runs)).toEqual({ kind: 'missing', number: 999 })
    expect(lookupStop('201-0', runs)).toEqual({ kind: 'invalid' })
    expect(lookupStop('', runs)).toEqual({ kind: 'invalid' })
  })
  it('mesmo pedido em saída encerrada e de novo na rota: vale a parada ativa', () => {
    const closed = runOf('4', 'closed', [stop(1, 700, 'failed')])
    const again = runOf('5', 'dispatched', [stop(1, 700, 'picked_up')])
    const r = lookupStop(dispatchCode(700), [closed, again])
    expect(r.kind === 'route' && r.run.id).toBe('5')
  })
})

describe('composeRoutes: junta entregas e saídas visíveis ao entregador', () => {
  const del = (id: string, number: number, status = 'picked_up'): MyDelivery => ({ id, status, fee: 0, assigned_at: '2026-12-12T20:00:00Z', delivered_at: null,
    order: { number, customer_name: 'C', customer_phone: '', address: null, total: 10, payment_method: 'pix', payment_status: 'pending', change_for: null, notes: null, status: 'out_for_delivery' } })
  it('paradas na ordem da loja, ocorrência só com motivo válido, avulsas à parte', () => {
    const out = composeRoutes(
      [del('a', 1), del('b', 2, 'failed'), del('c', 3), del('z', 9)],
      [{ id: 'a', run_id: 'R', run_position: 2, checked_at: 'x', occurrence: null, occurrence_at: null },
        { id: 'b', run_id: 'R', run_position: 1, checked_at: 'x', occurrence: 'refused', occurrence_at: 't' },
        { id: 'c', run_id: 'S', run_position: 1, checked_at: null, occurrence: 'bogus', occurrence_at: null },
        { id: 'z', run_id: null, run_position: null, checked_at: null, occurrence: null, occurrence_at: null }],
      [{ id: 'R', code: 'LOTE-0007', status: 'dispatched', created_at: 't', dispatched_at: 't', closed_at: null }])
    expect(out.runs).toHaveLength(1)
    expect(out.runs[0].stops.map((s) => s.order.number)).toEqual([2, 1])
    expect(out.runs[0].stops[0].occurrence).toBe('refused')
    // saída "S" não visível ao entregador: a entrega segue avulsa
    expect(out.singles.map((d) => d.id)).toEqual(['c', 'z'])
  })
})

describe('sameStoreDay', () => {
  const sp = 'America/Sao_Paulo'
  it('compara no fuso da loja', () => {
    const now = Date.UTC(2026, 11, 12, 15, 0) // 12/12 12h em Brasília
    expect(sameStoreDay('2026-12-12T04:00:00Z', sp, now)).toBe(true) // 01h em Brasília
    expect(sameStoreDay('2026-12-12T02:59:00Z', sp, now)).toBe(false) // 11/12 23h59 em Brasília
    expect(sameStoreDay(null, sp, now)).toBe(false)
    expect(sameStoreDay('não é data', sp, now)).toBe(false)
  })
  it('virada do dia: às 22h em Brasília (01h UTC) a rota das 20h ainda é de hoje', () => {
    const late = Date.UTC(2026, 11, 13, 1, 0) // 12/12 22h em Brasília
    expect(sameStoreDay('2026-12-12T23:00:00Z', sp, late)).toBe(true) // 12/12 20h
    expect(sameStoreDay('2026-12-13T00:30:00Z', sp, late)).toBe(true) // 12/12 21h30
    expect(sameStoreDay('2026-12-12T02:00:00Z', sp, late)).toBe(false) // 11/12 23h
    expect(sameStoreDay('2026-12-12T23:00:00Z', 'UTC', late)).toBe(false) // no relógio UTC já é outro dia
  })
})
