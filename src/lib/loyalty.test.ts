import { describe, expect, it } from 'vitest'
import { couponMessage, emptyReward, fmtPoints, pointsFor, redemptionState, rewardBenefit, rewardError, rewardPayload, ruleText, settingsError, type LedgerEntry } from './loyalty'

const nb = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('cálculo de pontos (igual ao banco)', () => {
  it('parte inteira de (subtotal − desconto) × taxa', () => {
    expect(pointsFor(80, 0, 1.5, 30)).toBe(120)
    expect(pointsFor(80, 10, 1, 0)).toBe(70)
    expect(pointsFor(10.99, 0, 1, 0)).toBe(10)
    expect(pointsFor(10.1, 0, 3, 0)).toBe(30)
  })
  it('abaixo do mínimo ou desconto maior que o subtotal não rende', () => {
    expect(pointsFor(20, 0, 1, 30)).toBe(0)
    expect(pointsFor(5, 10, 1, 0)).toBe(0)
  })
})

describe('textos', () => {
  it('pontos com e sem sinal', () => {
    expect(fmtPoints(1)).toBe('1 ponto')
    expect(nb(fmtPoints(1250))).toBe('1.250 pontos')
    expect(fmtPoints(120, true)).toBe('+120')
    expect(fmtPoints(-100, true)).toBe('−100')
  })
  it('benefício do prêmio', () => {
    expect(nb(rewardBenefit({ kind: 'fixed', value: 10, min_order_value: 0 }))).toBe('R$ 10,00 de desconto')
    expect(nb(rewardBenefit({ kind: 'percent', value: 15, min_order_value: 40 }))).toBe('15% de desconto em pedidos a partir de R$ 40,00')
    expect(rewardBenefit({ kind: 'free_delivery', value: 0, min_order_value: 0 })).toBe('Entrega grátis')
    expect(rewardBenefit({ kind: 'gift', value: 0, min_order_value: 50 })).toBe('Brinde no balcão')
  })
  it('regra da loja em uma frase', () => {
    expect(nb(ruleText({ points_per_real: 1.5, min_order_value: 30 }))).toBe('Cada R$ 1 em pedido entregue rende 1,5 ponto (pedidos a partir de R$ 30,00). A taxa de entrega não conta.')
    expect(ruleText({ points_per_real: 2, min_order_value: 0 })).toBe('Cada R$ 1 em pedido entregue rende 2 pontos. A taxa de entrega não conta.')
  })
  it('mensagem do cupom para o WhatsApp', () => {
    const m = couponMessage('Pizzaria', 'Ana Souza', { entry_id: 'x', kind: 'fixed', reward_name: 'R$ 10 de desconto', cost_points: 1000, coupon_code: 'PTS-ABC12345', expires_at: '2027-01-10T12:00:00Z', balance: 5 })
    expect(nb(m)).toContain('Olá, Ana! Você trocou 1.000 pontos na Pizzaria por: R$ 10 de desconto. Use o cupom PTS-ABC12345')
  })
})

const R = () => ({ ...emptyReward(), name: 'R$ 10 de desconto' })
describe('validação (mesmas regras do banco)', () => {
  it('prêmio', () => {
    expect(rewardError(emptyReward())).toMatch(/Nome/)
    expect(rewardError(R())).toBeNull()
    expect(rewardError({ ...R(), name: 'X' })).toMatch(/Nome/)
    expect(rewardError({ ...R(), cost_points: '0' })).toMatch(/Custo/)
    expect(rewardError({ ...R(), cost_points: '1,5' })).toMatch(/Custo/)
    expect(rewardError({ ...R(), kind: 'percent', value: '150' })).toMatch(/Percentual/)
    expect(rewardError({ ...R(), kind: 'fixed', value: '0' })).toMatch(/valor/)
    expect(rewardError({ ...R(), kind: 'gift', value: '', valid_days: '' })).toBeNull()
    expect(rewardError({ ...R(), valid_days: '400' })).toMatch(/Validade/)
  })
  it('brinde e entrega grátis não mandam valor', () => {
    expect(rewardPayload({ ...R(), kind: 'gift', value: '99' }).p_value).toBe(0)
    expect(rewardPayload({ ...R(), kind: 'free_delivery', value: '99' }).p_value).toBe(0)
    expect(rewardPayload({ ...R(), value: '12,5' }).p_value).toBe(12.5)
  })
  it('regra da loja', () => {
    expect(settingsError('1', '0')).toBeNull()
    expect(settingsError('1,5', '30')).toBeNull()
    expect(settingsError('0', '0')).toMatch(/Pontos/)
    expect(settingsError('101', '0')).toMatch(/Pontos/)
    expect(settingsError('1.005', '0')).toMatch(/Pontos/)
    expect(settingsError('1', '-2')).toMatch(/mínimo/)
  })
})

describe('situação do resgate no extrato', () => {
  const base: LedgerEntry = { id: '1', kind: 'redeem', points: -100, created_at: '', note: 'Cupom PTS-1', reward_name: 'R$ 10', order_id: null, order_number: null,
    coupon_id: 'c', coupon_code: 'PTS-1', coupon_used: false, coupon_active: true, coupon_expires_at: '2027-01-01T00:00:00Z', refunded: false }
  const now = new Date('2026-12-20T00:00:00Z')
  it('cada estado', () => {
    expect(redemptionState(base, now)).toBe('available')
    expect(redemptionState({ ...base, coupon_used: true }, now)).toBe('used')
    expect(redemptionState({ ...base, coupon_active: false }, now)).toBe('inactive')
    expect(redemptionState({ ...base, coupon_expires_at: '2026-12-01T00:00:00Z' }, now)).toBe('expired')
    expect(redemptionState({ ...base, refunded: true }, now)).toBe('refunded')
    expect(redemptionState({ ...base, coupon_id: null, coupon_code: null, note: 'Brinde entregue no balcão' }, now)).toBe('gift')
    expect(redemptionState({ ...base, coupon_id: null, coupon_code: null }, now)).toBe('removed')
  })
})
