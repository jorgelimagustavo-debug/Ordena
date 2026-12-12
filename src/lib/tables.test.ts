import { describe, expect, it } from 'vitest'
import { addLine, blockingRounds, activeRounds, labelIssue, linesCount, linesTotal, openedFor, quickLabels, roundPayload, setQuantity,
  tableState, tableSummary, type BoardTable, type Round } from './tables'

const fmt = (v: number) => `R$ ${v.toFixed(2)}`
const NOW = new Date('2026-12-13T20:00:00Z').getTime()
const ago = (m: number) => new Date(NOW - m * 60000).toISOString()
const session = (o: Partial<NonNullable<BoardTable['session']>> = {}) =>
  ({ id: 's', opened_at: ago(35), guests: 2, rounds: 2, total: 120, pending: 1, ready: 0, last_round_at: ago(5), ...o })

describe('quadro do salão', () => {
  it('situação da mesa', () => {
    expect(tableState({ session: null })).toBe('free')
    expect(tableState({ session: session() })).toBe('open')
    expect(tableState({ session: session({ ready: 1 }) })).toBe('ready')
  })
  it('tempo aberta', () => {
    expect(openedFor(ago(0), NOW)).toBe('agora')
    expect(openedFor(ago(35), NOW)).toBe('35 min')
    expect(openedFor(ago(65), NOW)).toBe('1 h 05')
    expect(openedFor(ago(120), NOW)).toBe('2 h')
  })
  it('resumo acessível', () => {
    expect(tableSummary({ id: '1', label: 'Mesa 1', sort_order: 1, session: null }, fmt, NOW)).toBe('Mesa 1, livre')
    expect(tableSummary({ id: '1', label: 'Mesa 1', sort_order: 1, session: session({ rounds: 1, ready: 2 }) }, fmt, NOW))
      .toBe('Mesa 1, ocupada há 35 min, 1 rodada, R$ 120.00, 2 prontas para servir')
  })
  it('rodadas que impedem fechar e rodadas que contam', () => {
    const r = (status: string) => ({ id: status, number: 1, status, total: 10, notes: null, created_at: ago(1), payment_status: 'unpaid', items: [] }) as Round
    const d = { rounds: ['confirmed', 'preparing', 'ready', 'delivered', 'cancelled', 'pending'].map(r) }
    expect(blockingRounds(d).map((x) => x.status)).toEqual(['confirmed', 'preparing', 'pending'])
    expect(activeRounds(d)).toHaveLength(5)
  })
})

describe('rodada em montagem', () => {
  const base = { product_id: 'p1', name: 'Pizza', unit: 40, quantity: 1, addon_ids: [], addon_names: [], notes: '' }
  it('junta itens iguais e separa os diferentes', () => {
    let l = addLine([], base)
    l = addLine(l, base)
    l = addLine(l, { ...base, notes: ' sem cebola ' })
    l = addLine(l, { ...base, addon_ids: ['b', 'a'] })
    l = addLine(l, { ...base, addon_ids: ['a', 'b'] })
    expect(l.map((x) => x.quantity)).toEqual([2, 1, 2])
    expect(l[1].notes).toBe('sem cebola')
    expect(linesCount(l)).toBe(5)
    expect(linesTotal(l)).toBe(200)
  })
  it('limite de 99 e remoção ao zerar', () => {
    let l = addLine([], { ...base, quantity: 98 })
    l = addLine(l, { ...base, quantity: 5 })
    expect(l[0].quantity).toBe(99)
    expect(setQuantity(l, l[0].key, 3)[0].quantity).toBe(3)
    expect(setQuantity(l, l[0].key, 0)).toEqual([])
  })
  it('payload sem preço, com combo e observação', () => {
    const l = addLine(addLine([], { ...base, addon_ids: ['a'], notes: 'bem passada' }), { combo_id: 'c1', name: 'Combo', unit: 45, quantity: 2, addon_ids: [], addon_names: [], notes: '' })
    expect(roundPayload(l)).toEqual([{ product_id: 'p1', quantity: 1, addon_ids: ['a'], notes: 'bem passada' }, { combo_id: 'c1', quantity: 2 }])
    expect(JSON.stringify(roundPayload(l))).not.toContain('unit')
  })
})

describe('cadastro de mesas', () => {
  const existing = [{ id: '1', label: 'Mesa 1', sort_order: 1 }, { id: '2', label: 'Varanda', sort_order: 4 }]
  it('valida o nome', () => {
    expect(labelIssue('  ', existing)).toBe('Informe o nome da mesa')
    expect(labelIssue('x'.repeat(41), existing)).toBe('Use até 40 caracteres')
    expect(labelIssue(' mesa  1 ', existing)).toBe('Já existe uma mesa com esse nome')
    expect(labelIssue('Mesa 1', existing, '1')).toBeNull()
    expect(labelIssue('Mesa 2', existing)).toBeNull()
  })
  it('cadastro rápido pula nomes existentes e continua a ordem', () => {
    expect(quickLabels(3, existing)).toEqual([{ label: 'Mesa 2', sort_order: 5 }, { label: 'Mesa 3', sort_order: 6 }, { label: 'Mesa 4', sort_order: 7 }])
    expect(quickLabels(0, existing)).toEqual([])
    expect(quickLabels(500, [])).toHaveLength(100)
  })
})
