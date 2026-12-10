import { describe, expect, it } from 'vitest'
import { changeIssue, parseMoney, phoneIssue, trackingSteps } from './checkout'

const fmt = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`

describe('checkout: valores digitados', () => {
  it('aceita formatos comuns de dinheiro', () => {
    expect(parseMoney('100')).toBe(100)
    expect(parseMoney('100,50')).toBe(100.5)
    expect(parseMoney('R$ 1.000,00')).toBe(1000)
    expect(parseMoney('1.000')).toBe(1000)
    expect(parseMoney('50.5')).toBe(50.5)
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
    expect(parseMoney('0')).toBeNull()
  })
  it('troco: vazio sem aviso, menor que o total avisa', () => {
    expect(changeIssue('', 54, fmt)).toBeNull()
    expect(changeIssue('100', 54, fmt)).toBeNull()
    expect(changeIssue('54', 54, fmt)).toBeNull()
    expect(changeIssue('50', 54, fmt)).toBe('O troco precisa ser para um valor acima do total (R$ 54,00).')
    expect(changeIssue('cem', 54, fmt)).toBe('Digite só o valor, ex.: 100')
    expect(changeIssue('20', null, fmt)).toBeNull()
  })
  it('telefone: mesma faixa do servidor', () => {
    expect(phoneIssue('')).toBeNull()
    expect(phoneIssue('(41) 90000-1123')).toBeNull()
    expect(phoneIssue('(41) 3333-4444')).toBeNull()
    expect(phoneIssue('(41) 9000')).toMatch(/DDD/)
  })
})

describe('acompanhamento: etapas', () => {
  it('entrega e retirada têm fluxos próprios', () => {
    expect(trackingSteps('delivery', 'preparing').map((s) => `${s.status}:${s.state}`)).toEqual(
      ['pending:done', 'confirmed:done', 'preparing:current', 'out_for_delivery:next', 'delivered:next'])
    expect(trackingSteps('pickup', 'ready').map((s) => s.status)).toContain('ready')
    expect(trackingSteps('pickup', 'ready').find((s) => s.state === 'current')?.status).toBe('ready')
  })
  it('concluído marca tudo; cancelado não tem etapas', () => {
    expect(trackingSteps('delivery', 'delivered').every((s) => s.state === 'done')).toBe(true)
    expect(trackingSteps('pickup', 'cancelled')).toEqual([])
  })
  it('"pronto" num pedido de entrega fica em preparo', () => {
    expect(trackingSteps('delivery', 'ready').find((s) => s.state === 'current')?.status).toBe('preparing')
  })
})
