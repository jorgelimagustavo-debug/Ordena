import { describe, expect, it } from 'vitest'
import { addressLine, changeToBring, estimateFor, hasNotes, itemsSummary, nextActions, orderAge, orderTiming, primaryAction, QUEUE_LIMIT, queueNotice, queueOldestFirst, queueTitle, sortQueue, unseenPending } from './orderQueue'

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

// ── Pente-fino B2: fila com mais pedidos em andamento do que o limite ────────────────────────────────
describe('janela da fila (B2)', () => {
  // 230 pedidos esquecidos de ontem + 30 de hoje, todos em andamento
  const day = (d: number, i: number) => new Date(Date.UTC(2026, 11, d, 12, 0) + i * 60_000).toISOString()
  const orders = [
    ...Array.from({ length: 230 }, (_, i) => ({ id: `velho-${i}`, created_at: day(20, i) })),
    ...Array.from({ length: 30 }, (_, i) => ({ id: `hoje-${i}`, created_at: day(22, i) })),
  ]
  // o que o servidor devolve para cada forma de consulta (order + limit), como o PostgREST
  const fetch = (asc: boolean, limit: number) =>
    [...orders].sort((a, b) => (asc ? 1 : -1) * (Date.parse(a.created_at) - Date.parse(b.created_at))).slice(0, limit)

  it('a consulta antiga (do mais antigo, limite 200) escondia TODOS os pedidos de hoje', () => {
    expect(fetch(true, QUEUE_LIMIT).some((o) => o.id.startsWith('hoje'))).toBe(false)
  })
  it('a consulta nova (mais recentes, limite 200) traz todos os pedidos de hoje', () => {
    const shown = queueOldestFirst(fetch(false, QUEUE_LIMIT))
    expect(shown).toHaveLength(QUEUE_LIMIT)
    expect(shown.filter((o) => o.id.startsWith('hoje'))).toHaveLength(30)
    expect(shown.at(-1)?.id).toBe('hoje-29') // o mais novo de todos está na lista
  })
  it('mostra do mais antigo para o mais novo (ordem de chegada preservada para sortQueue)', () => {
    const shown = queueOldestFirst(fetch(false, QUEUE_LIMIT))
    const times = shown.map((o) => Date.parse(o.created_at))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(shown[0].id).toBe('velho-60') // os 60 mais antigos ficaram de fora da janela
  })
  it('queueOldestFirst não altera a lista recebida', () => {
    const rows = fetch(false, 3); const copy = [...rows]
    queueOldestFirst(rows)
    expect(rows).toEqual(copy)
  })
  it('avisa os pedidos antigos e os que ficaram de fora', () => {
    const n = queueNotice({ total: 260, shown: 200, older: 230 })
    expect(n.older).toBe(230)
    expect(n.hidden).toBe(60)
    expect(n.olderText).toBe('230 pedidos continuam em andamento desde dias anteriores. Finalize ou cancele para manter a fila em dia.')
    expect(n.hiddenText).toBe('Mostrando os 200 pedidos mais recentes. 60 pedidos mais antigos ficaram de fora desta lista.')
  })
  it('singular e plural', () => {
    expect(queueNotice({ total: 201, shown: 200, older: 1 }).olderText).toMatch(/^1 pedido continua em andamento/)
    expect(queueNotice({ total: 201, shown: 200, older: 1 }).hiddenText).toMatch(/1 pedido mais antigo ficou de fora/)
  })
  it('fila normal: nenhum aviso', () => {
    const n = queueNotice({ total: 12, shown: 12, older: 0 })
    expect(n).toEqual({ older: 0, hidden: 0, olderText: null, hiddenText: null })
  })
  it('contagens ainda carregando ou com erro não geram aviso', () => {
    expect(queueNotice({ total: null, shown: 200, older: null })).toEqual({ older: 0, hidden: 0, olderText: null, hiddenText: null })
  })
  it('visão de antigos com mais de 200: avisa que há mais para finalizar', () => {
    const n = queueNotice({ total: 260, shown: 200, older: 230, oldView: true })
    expect(n.hidden).toBe(30)
    expect(n.hiddenText).toBe('Mostrando os 200 pedidos antigos mais antigos. Finalize estes para ver os demais (30).')
  })
  it('visão de antigos que cabe na tela: sem aviso de janela', () => {
    expect(queueNotice({ total: 40, shown: 10, older: 10, oldView: true }).hiddenText).toBeNull()
  })
})
