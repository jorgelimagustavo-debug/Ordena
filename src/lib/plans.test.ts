import { describe, expect, it } from 'vitest'
import { unlimitedLabel } from './plans'

describe('unlimitedLabel', () => {
  it('concorda com o nome do recurso', () => {
    expect(unlimitedLabel('Categorias')).toBe('Categorias ilimitadas')
    expect(unlimitedLabel('Produtos')).toBe('Produtos ilimitados')
    expect(unlimitedLabel('Funcionários')).toBe('Funcionários ilimitados')
    expect(unlimitedLabel('Entregadores')).toBe('Entregadores ilimitados')
    expect(unlimitedLabel('Mesas ')).toBe('Mesas ilimitadas')
  })
})
