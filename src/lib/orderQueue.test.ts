import { describe, expect, it } from 'vitest'
import { addressLine, changeToBring, hasNotes, itemsSummary, nextActions, orderAge, primaryAction, queueTitle } from './orderQueue'

const T0 = Date.parse('2026-12-10T20:00:00Z')
const at = (min: number) => new Date(T0 - min * 60000).toISOString()

describe('próximas ações (mesmas regras do servidor)', () => {
  it('pendente só confirma', () => {
    expect(nextActions({ status: 'pending', fulfillment: 'delivery' }).map((a) => a.to)).toEqual(['confirmed'])
    expect(primaryAction({ status: 'pending', fulfillment: 'pickup' })?.short).toBe('Confirmar')
  })
  it('pronto: entrega sai para entrega; retirada e mesa concluem', () => {
    expect(nextActions({ status: 'ready', fulfillment: 'delivery' }).map((a) => a.to)).toEqual(['out_for_delivery'])
    expect(nextActions({ status: 'ready', fulfillment: 'pickup' }).map((a) => a.to)).toEqual(['delivered'])
    expect(nextActions({ status: 'ready', fulfillment: 'dine_in' }).map((a) => a.to)).toEqual(['delivered'])
  })
  it('confirmado oferece preparo e pronto; a principal é iniciar preparo', () => {
    expect(nextActions({ status: 'confirmed', fulfillment: 'pickup' }).map((a) => a.to)).toEqual(['preparing', 'ready'])
    expect(primaryAction({ status: 'confirmed', fulfillment: 'pickup' })?.to).toBe('preparing')
  })
  it('respeita as permissões do papel (cozinha só prepara)', () => {
    const kitchen = (p: string) => p === 'kitchen.update'
    expect(nextActions({ status: 'pending', fulfillment: 'pickup' }, kitchen)).toEqual([])
    expect(nextActions({ status: 'confirmed', fulfillment: 'pickup' }, kitchen).map((a) => a.to)).toEqual(['preparing', 'ready'])
    expect(nextActions({ status: 'ready', fulfillment: 'pickup' }, kitchen)).toEqual([])
  })
  it('finalizados não têm ação', () => {
    expect(primaryAction({ status: 'delivered', fulfillment: 'pickup' })).toBeNull()
    expect(primaryAction({ status: 'cancelled', fulfillment: 'delivery' })).toBeNull()
  })
  it('rótulos da janela preservados (contratos)', () => {
    expect(primaryAction({ status: 'pending', fulfillment: 'pickup' })?.label).toBe('Confirmar pedido')
    expect(primaryAction({ status: 'out_for_delivery', fulfillment: 'delivery' })?.label).toBe('Entregue')
  })
})

describe('tempo do pedido e urgência', () => {
  it('rótulos', () => {
    expect(orderAge(at(0), T0, 'pending').label).toBe('agora')
    expect(orderAge(at(7), T0, 'pending').label).toBe('há 7 min')
    expect(orderAge(at(60), T0, 'confirmed').label).toBe('há 1 h')
    expect(orderAge(at(65), T0, 'confirmed').label).toBe('há 1 h 05')
    expect(orderAge(at(3000), T0, 'delivered').label).toBe('há 2 d')
  })
  it('pendente: atenção aos 5 min, atrasado aos 10', () => {
    expect(orderAge(at(4), T0, 'pending').urgency).toBe('normal')
    expect(orderAge(at(5), T0, 'pending').urgency).toBe('attention')
    expect(orderAge(at(10), T0, 'pending').urgency).toBe('late')
  })
  it('em andamento: 40 e 60 min; finalizado nunca é urgente', () => {
    expect(orderAge(at(39), T0, 'preparing').urgency).toBe('normal')
    expect(orderAge(at(40), T0, 'preparing').urgency).toBe('attention')
    expect(orderAge(at(61), T0, 'out_for_delivery').urgency).toBe('late')
    expect(orderAge(at(500), T0, 'delivered').urgency).toBe('normal')
  })
  it('relógio adiantado no aparelho não gera tempo negativo', () => {
    expect(orderAge(new Date(T0 + 120000).toISOString(), T0, 'pending')).toMatchObject({ minutes: 0, label: 'agora' })
  })
})

describe('resumo do cartão', () => {
  const items = [{ name: 'Pizza', quantity: 2, notes: null }, { name: 'Coca', quantity: 1, notes: '' }, { name: 'Pudim', quantity: 3, notes: null }]
  it('itens resumidos e contagem total', () => {
    expect(itemsSummary(items)).toEqual({ text: '2x Pizza, 1x Coca +1', count: 6 })
    expect(itemsSummary(items.slice(0, 1))).toEqual({ text: '2x Pizza', count: 2 })
    expect(itemsSummary([])).toEqual({ text: '', count: 0 })
  })
  it('observações do pedido ou dos itens', () => {
    expect(hasNotes({ notes: null, order_items: items })).toBe(false)
    expect(hasNotes({ notes: '  ', order_items: items })).toBe(false)
    expect(hasNotes({ notes: 'Tocar a campainha', order_items: items })).toBe(true)
    expect(hasNotes({ notes: null, order_items: [{ name: 'X', quantity: 1, notes: 'sem cebola' }] })).toBe(true)
  })
  it('troco a levar só em dinheiro acima do total', () => {
    expect(changeToBring({ payment_method: 'cash', total: 123, change_for: 150 })).toBe(27)
    expect(changeToBring({ payment_method: 'cash', total: '123.00', change_for: '123.00' })).toBeNull()
    expect(changeToBring({ payment_method: 'pix', total: 123, change_for: 150 })).toBeNull()
  })
  it('endereço em uma linha', () => {
    expect(addressLine({ street: 'Rua de Teste', number: '10', complement: 'Casa 2', neighborhood: 'Centro' })).toBe('Rua de Teste, 10 - Casa 2 - Centro')
    expect(addressLine({ street: 'Av. Brasil', neighborhood: '' })).toBe('Av. Brasil')
    expect(addressLine(null)).toBe('')
  })
  it('título da aba com pendentes', () => {
    expect(queueTitle(0)).toBe('Pedidos · ORDENA')
    expect(queueTitle(3)).toBe('(3) Pedidos · ORDENA')
  })
})
