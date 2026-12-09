import { describe, expect, it } from 'vitest'
import { completeStep, currentStep, goToStep, missingLabel, recommendations, TOTAL_STEPS } from './wizard'

describe('progresso do assistente', () => {
  it('são 6 etapas; sem progresso começa na 2 (a 1 cria a loja)', () => {
    expect(TOTAL_STEPS).toBe(6)
    expect(currentStep(null)).toBe(2)
    expect(currentStep({})).toBe(2)
    expect(currentStep({ step: 9 })).toBe(2)
    expect(currentStep({ step: 4 })).toBe(4)
  })

  it('concluir uma etapa marca e avança, sem duplicar', () => {
    const a = completeStep({ v: 1, step: 2, done: ['basics'] }, 'brand')
    expect(a).toEqual({ v: 1, step: 3, done: ['basics', 'brand'] })
    expect(completeStep(a, 'brand').done).toEqual(['basics', 'brand'])
  })

  it('concluir uma etapa anterior não faz o ponteiro voltar', () => {
    expect(completeStep({ step: 5, done: ['basics'] }, 'brand').step).toBe(5)
  })

  it('a revisão é a última etapa', () => {
    expect(completeStep({ step: 6 }, 'review').step).toBe(6)
  })

  it('preserva a data de conclusão já registrada pelo servidor', () => {
    expect(completeStep({ step: 6, completed_at: '2026-12-09T10:00:00Z' }, 'menu').completed_at).toBe('2026-12-09T10:00:00Z')
  })

  it('ir para uma etapa fica entre 2 e 6', () => {
    expect(goToStep({ step: 4 }, 1).step).toBe(2)
    expect(goToStep({ step: 4 }, 8).step).toBe(6)
    expect(goToStep(null, 3)).toEqual({ v: 1, step: 3 })
  })
})

describe('pendências e recomendações', () => {
  it('traduz os códigos do servidor e aponta a etapa', () => {
    expect(missingLabel('menu').step).toBe(5)
    expect(missingLabel('payment').step).toBe(4)
    expect(missingLabel('outro')).toEqual({ label: 'outro', step: 6 })
  })

  it('recomenda só o que realmente falta', () => {
    const all = recommendations({ accepts_delivery: true }, 0).map((r) => r.step)
    expect(all).toEqual([2, 2, 2, 3, 3, 4])
    const none = recommendations({ logo_path: 'l', cover_path: 'c', description: 'x', address_line: 'Rua', opening_hours: { mon: [['18:00', '23:00']] }, accepts_delivery: true }, 2)
    expect(none).toEqual([])
    expect(recommendations({ logo_path: 'l', cover_path: 'c', description: 'x', address_line: 'Rua', opening_hours: { mon: [] }, accepts_delivery: false }, 0)).toHaveLength(1)
  })
})
