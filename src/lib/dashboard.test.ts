import { describe, expect, it } from 'vitest'
import { attentionItems, avgTicket, dayLabel, fillDays, firstName, kitchenCounts, minutesText, oldestPendingMinutes, periodRange, totals, versus } from './dashboard'

describe('dashboard', () => {
  it('periodRange: 7 e 30 dias inclusivos terminando hoje', () => {
    expect(periodRange('2026-12-20', '7d')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(periodRange('2026-12-20', 'today')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
    expect(periodRange('2026-03-01', '30d')).toEqual({ from: '2026-01-31', to: '2026-03-01' })
  })

  it('fillDays completa os dias sem venda com zero e converte texto em número', () => {
    const s = fillDays([{ day: '2026-12-15', orders: '2', sales: '50.5' }], '2026-12-14', '2026-12-16')
    expect(s).toEqual([{ day: '2026-12-14', orders: 0, sales: 0 }, { day: '2026-12-15', orders: 2, sales: 50.5 }, { day: '2026-12-16', orders: 0, sales: 0 }])
    expect(fillDays([], '2026-01-31', '2026-03-01')).toHaveLength(30)
  })

  it('avgTicket não inventa valor sem pedidos', () => {
    expect(avgTicket(0, 0)).toBeNull()
    expect(avgTicket('100', 3)).toBe(33.33)
  })

  it('versus compara com ontem e ignora base zero', () => {
    expect(versus(12, 10)).toEqual({ text: '+20% vs ontem', trend: 'up' })
    expect(versus(5, 10)).toEqual({ text: '−50% vs ontem', trend: 'down' })
    expect(versus(10, 10)?.trend).toBe('flat')
    expect(versus(10, 0)).toBeNull()
  })

  it('totals soma a série', () => {
    expect(totals([{ day: 'a', orders: 1, sales: 10 }, { day: 'b', orders: 2, sales: 5.5 }])).toEqual({ orders: 3, sales: 15.5 })
  })

  it('kitchenCounts e pendente mais antigo', () => {
    const now = Date.parse('2026-12-20T20:00:00Z')
    const open = [
      { id: '1', number: 1, status: 'pending', created_at: '2026-12-20T19:48:00Z' },
      { id: '2', number: 2, status: 'pending', created_at: '2026-12-20T19:55:00Z' },
      { id: '3', number: 3, status: 'confirmed', created_at: '2026-12-20T19:30:00Z' },
      { id: '4', number: 4, status: 'preparing', created_at: '2026-12-20T19:30:00Z' },
      { id: '5', number: 5, status: 'ready', created_at: '2026-12-20T19:30:00Z' },
      { id: '6', number: 6, status: 'out_for_delivery', created_at: '2026-12-20T19:30:00Z' },
    ]
    expect(kitchenCounts(open)).toEqual({ pending: 2, preparing: 2, ready: 1, out: 1 })
    expect(kitchenCounts(null)).toEqual({ pending: 0, preparing: 0, ready: 0, out: 0 })
    expect(oldestPendingMinutes(open, now)).toBe(12)
    expect(oldestPendingMinutes([], now)).toBeNull()
  })

  it('minutesText', () => {
    expect(minutesText(0)).toBe('agora há pouco')
    expect(minutesText(12)).toBe('há 12 min')
    expect(minutesText(60)).toBe('há 1 h')
    expect(minutesText(75)).toBe('há 1 h 15 min')
  })

  it('attentionItems: ordem, tons e destino da cozinha conforme permissão', () => {
    const none = attentionItems({ pending: 0, oldestPending: null, preparing: 0, ready: 0, canKitchen: true })
    expect(none).toEqual([])
    const all = attentionItems({ pending: 2, oldestPending: 12, preparing: 3, ready: 1, canKitchen: false })
    expect(all.map((i) => i.key)).toEqual(['pending', 'kitchen'])
    expect(all[0]).toMatchObject({ tone: 'danger', title: '2 pedidos aguardando confirmação', to: 'pedidos' })
    expect(all[1]).toMatchObject({ title: 'Cozinha: 3 em preparo · 1 pronto para sair', to: 'pedidos' })
    const fresh = attentionItems({ pending: 1, oldestPending: 3, preparing: 1, ready: 0, canKitchen: true })
    expect(fresh[0].tone).toBe('warning')
    expect(fresh[1].to).toBe('cozinha')
  })

  it('dayLabel e firstName', () => {
    expect(dayLabel('2026-12-20', false)).toBe('dom')
    expect(dayLabel('2026-12-05', true)).toBe('5')
    expect(firstName('  Maria  da Silva ')).toBe('Maria')
    expect(firstName(null)).toBe('')
  })
})
