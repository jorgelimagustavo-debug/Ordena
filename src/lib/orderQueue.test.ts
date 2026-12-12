import { describe, expect, it } from 'vitest'
import { addressLine, changeToBring, estimateFor, hasNotes, itemsSummary, nextActions, orderAge, orderTiming, primaryAction, queueTitle, sortQueue, unseenPending } from './orderQueue'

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
  it('título da aba prioriza pedidos novos não abertos', () => {
    expect(queueTitle(3, 1)).toBe('(1) Novo pedido · ORDENA')
    expect(queueTitle(3, 2)).toBe('(2) Novos pedidos · ORDENA')
    expect(queueTitle(0, 0)).toBe('Pedidos · ORDENA')
  })
})

describe('tempo estimado e atrasados', () => {
  const Z = 'aaaaaaaa-0000-4000-8000-000000000001'
  it('estimativa: região de entrega > loja; sem valor configurado, nenhuma', () => {
    expect(estimateFor({ fulfillment: 'delivery', zone_id: Z }, 40, { [Z]: 55 })).toBe(55)
    expect(estimateFor({ fulfillment: 'delivery', zone_id: Z }, 40, { [Z]: null })).toBe(40)
    expect(estimateFor({ fulfillment: 'pickup', zone_id: Z }, 40, { [Z]: 55 })).toBe(40)
    expect(estimateFor({ fulfillment: 'delivery', zone_id: null }, 30)).toBe(30)
    expect(estimateFor({ fulfillment: 'pickup' }, 0)).toBeNull()
    expect(estimateFor({ fulfillment: 'pickup' }, null)).toBeNull()
    expect(estimateFor({ fulfillment: 'pickup' }, undefined)).toBeNull()
  })
  it('atrasado só depois de passar do horário do pedido + estimativa', () => {
    expect(orderTiming(at(40), T0, 'preparing', 40)).toMatchObject({ lateBy: null, urgency: 'attention', estimate: 40, dueAt: T0 })
    expect(orderTiming(at(41), T0, 'preparing', 40)).toMatchObject({ lateBy: 1, urgency: 'late' })
    expect(orderTiming(at(55), T0, 'out_for_delivery', 40).lateBy).toBe(15)
    expect(orderTiming(at(31), T0, 'confirmed', 40).urgency).toBe('normal')
    expect(orderTiming(at(32), T0, 'confirmed', 40).urgency).toBe('attention')
    // estimativa maior que os limites antigos: 60 min não é atraso se a loja promete 90
    expect(orderTiming(at(61), T0, 'preparing', 90)).toMatchObject({ lateBy: null, urgency: 'normal' })
  })
  it('pendente mantém o aviso de confirmação rápida e também atrasa pela estimativa', () => {
    expect(orderTiming(at(6), T0, 'pending', 40).urgency).toBe('attention')
    expect(orderTiming(at(12), T0, 'pending', 40)).toMatchObject({ urgency: 'late', lateBy: null })
    expect(orderTiming(at(45), T0, 'pending', 40).lateBy).toBe(5)
  })
  it('finalizado nunca atrasa; sem estimativa valem as regras anteriores', () => {
    expect(orderTiming(at(500), T0, 'delivered', 40)).toMatchObject({ lateBy: null, dueAt: null, urgency: 'normal' })
    expect(orderTiming(at(61), T0, 'preparing', null)).toMatchObject({ lateBy: null, dueAt: null, urgency: 'late' })
  })
  it('fila: atrasados no topo (mais atrasado primeiro), demais na ordem de chegada', () => {
    const q = [{ id: 'a', created_at: at(10), l: null }, { id: 'b', created_at: at(9), l: 3 }, { id: 'c', created_at: at(8), l: null }, { id: 'd', created_at: at(7), l: 8 }]
    expect(sortQueue(q, (o) => o.l).map((o) => o.id)).toEqual(['d', 'b', 'a', 'c'])
    expect(sortQueue(q.map((o) => ({ ...o, l: null })), (o) => o.l).map((o) => o.id)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('pedidos novos: pendentes não abertos neste aparelho; balcão não conta', () => {
    const rows = [{ id: '1', status: 'pending', source: 'storefront' }, { id: '2', status: 'pending', source: 'storefront' },
      { id: '3', status: 'confirmed', source: 'storefront' }, { id: '4', status: 'pending', source: 'manual' }]
    expect(unseenPending(rows, new Set(['2']))).toEqual(['1'])
    expect(unseenPending(rows, new Set())).toEqual(['1', '2'])
  })
})
