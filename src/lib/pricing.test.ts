import { describe, expect, it } from 'vitest'
import { breakdownLines, cardPrice, cheapestWith, daysUntil, overLimits, quoteChanged, type Quote } from './pricing'

const PRO = { price_monthly: 149.9, price_yearly: 1529, yearly_discount_pct: 15, promo_discount_pct: 0 }

const baseQuote = (o: Partial<Quote> = {}): Quote => ({
  kind: 'upgrade', amount: 149.9, credit: 0, price: 149.9, billing_cycle: 'monthly',
  breakdown: { cycle: 'monthly', list_price: 149.9, yearly_discount: 0, yearly_discount_pct: 0, promo_discount: 0, promo_discount_pct: 0, final_price: 149.9, monthly_equivalent: 149.9 },
  credit_leftover: 0, bonus_days: 0, effective_at: null, next_charge: { amount: 149.9, at: null },
  current_status: 'active', trial_ends_at: null, changes: { gained: [], lost: [], limits: [] }, ...o,
})

describe('cardPrice (mesma fórmula do banco)', () => {
  it('mensal: sem desconto', () => {
    expect(cardPrice(PRO, 'monthly')).toEqual({ list: 149.9, final: 149.9, saving: 0, savingPct: 0, monthlyEquivalent: 149.9 })
  })
  it('anual: original 12×, economia de 15% e equivalente mensal', () => {
    expect(cardPrice(PRO, 'yearly')).toEqual({ list: 1798.8, final: 1529, saving: 269.8, savingPct: 15, monthlyEquivalent: 127.42 })
  })
  it('anual sem preço gravado usa o percentual', () => {
    expect(cardPrice({ ...PRO, price_yearly: null }, 'yearly').final).toBe(1528.98)
  })
  it('promoção é aplicada por cima do anual (como private.version_price)', () => {
    const p = cardPrice({ price_monthly: 100, price_yearly: 1000, yearly_discount_pct: 15, promo_discount_pct: 10 }, 'yearly')
    expect(p).toMatchObject({ list: 1200, final: 900, saving: 300, savingPct: 25 })
    expect(cardPrice({ price_monthly: 100, price_yearly: 1000, yearly_discount_pct: 15, promo_discount_pct: 10 }, 'monthly').final).toBe(90)
  })
})

describe('breakdownLines (revisão antes de confirmar)', () => {
  it('anual com crédito: original, desconto, preço, crédito e total', () => {
    const q = baseQuote({ amount: 1487.8, credit: 41.2, price: 1529, billing_cycle: 'yearly',
      breakdown: { cycle: 'yearly', list_price: 1798.8, yearly_discount: 269.8, yearly_discount_pct: 15, promo_discount: 0, promo_discount_pct: 0, final_price: 1529, monthly_equivalent: 127.42 } })
    const l = breakdownLines(q).map((x) => `${x.label} = ${x.value}`.replace(/\u00a0/g, ' '))
    expect(l).toEqual([
      'Valor original (12 × R$ 149,90) = R$ 1.798,80',
      'Desconto anual (15%) = − R$ 269,80',
      'Preço do plano = R$ 1.529,00',
      'Crédito do período não usado = − R$ 41,20',
      'Total a pagar agora = R$ 1.487,80',
    ])
  })
  it('linha de promoção só aparece quando existe', () => {
    expect(breakdownLines(baseQuote()).some((x) => /promocional/.test(x.label))).toBe(false)
    const q = baseQuote({ amount: 90, breakdown: { ...baseQuote().breakdown, list_price: 100, promo_discount: 10, promo_discount_pct: 10, final_price: 90 } })
    expect(breakdownLines(q).find((x) => /promocional/.test(x.label))?.value.replace(/\u00a0/g, ' ')).toBe('− R$ 10,00')
  })
  it('crédito excedente: mostra só o crédito usado e os dias extras', () => {
    const q = baseQuote({ amount: 0, credit: 1524.81, price: 249.9, credit_leftover: 1274.91, bonus_days: 158,
      breakdown: { ...baseQuote().breakdown, list_price: 249.9, final_price: 249.9 } })
    const l = breakdownLines(q)
    expect(l.find((x) => /Crédito/.test(x.label))?.value.replace(/\u00a0/g, ' ')).toBe('− R$ 249,90')
    expect(l.find((x) => /Sobra/.test(x.label))?.value).toBe('+ 158 dias')
    expect(l.at(-1)?.value.replace(/\u00a0/g, ' ')).toBe('R$ 0,00')
  })
})

describe('auxiliares', () => {
  it('quoteChanged lê a cotação nova do erro P0409', () => {
    const q = baseQuote({ amount: 70.15 })
    expect(quoteChanged({ code: 'P0409', details: JSON.stringify({ code: 'quote_changed', quote: q }) })?.amount).toBe(70.15)
    expect(quoteChanged({ code: '22023', details: null })).toBeNull()
    expect(quoteChanged({ code: 'P0409', details: 'não-json' })).toBeNull()
  })
  it('overLimits aponta limites abaixo do uso atual', () => {
    const q = baseQuote({ changes: { gained: [], lost: [], limits: [
      { key: 'max_products', name: 'Produtos', from: 300, to: 80, used: 90 },
      { key: 'max_employees', name: 'Funcionários', from: 10, to: 2, used: 1 },
      { key: 'max_couriers', name: 'Entregadores', from: 2, to: null, used: 5 }] } })
    expect(overLimits(q).map((l) => l.key)).toEqual(['max_products'])
  })
  it('daysUntil arredonda para cima e nunca é negativo', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    expect(daysUntil('2026-12-17T23:46:00Z', now)).toBe(9)
    expect(daysUntil('2026-12-01T00:00:00Z', now)).toBe(0)
    expect(daysUntil(null, now)).toBe(0)
  })
  it('cheapestWith escolhe o plano mais barato com o recurso', () => {
    const plans = [
      { code: 'master', version: { price_monthly: 249.9 }, entitlements: [{ feature_key: 'crm', enabled: true }] },
      { code: 'pro', version: { price_monthly: 149.9 }, entitlements: [{ feature_key: 'crm', enabled: true }] },
      { code: 'basic', version: { price_monthly: 79.9 }, entitlements: [{ feature_key: 'crm', enabled: false }] },
    ]
    expect(cheapestWith(plans, 'crm')?.code).toBe('pro')
    expect(cheapestWith(plans, 'inexistente')).toBeUndefined()
  })
})
