import { describe, expect, it } from 'vitest'
import { groupProblem, moveItem, priceParams } from './menuBulk'

describe('moveItem', () => {
  it('troca com o vizinho de cima e de baixo', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
  })
  it('nos limites não faz nada', () => {
    expect(moveItem(['a', 'b'], 0, -1)).toBeNull()
    expect(moveItem(['a', 'b'], 1, 1)).toBeNull()
    expect(moveItem([], 0, 1)).toBeNull()
  })
  it('não altera a lista original', () => {
    const l = ['a', 'b']; moveItem(l, 0, 1); expect(l).toEqual(['a', 'b'])
  })
})

describe('priceParams', () => {
  it('converte as escolhas da tela', () => {
    expect(priceParams('up_percent', '10')).toEqual({ mode: 'percent', value: 10 })
    expect(priceParams('down_percent', '15,5')).toEqual({ mode: 'percent', value: -15.5 })
    expect(priceParams('plus', '1,999')).toEqual({ mode: 'amount', value: 2 })
    expect(priceParams('minus', '2.5')).toEqual({ mode: 'amount', value: -2.5 })
    expect(priceParams('set', '0')).toEqual({ mode: 'set', value: 0 })
  })
  it('recusa valores vazios, zero ou fora da faixa do servidor', () => {
    expect(priceParams('up_percent', '')).toBeTypeOf('string')
    expect(priceParams('up_percent', 'abc')).toBeTypeOf('string')
    expect(priceParams('plus', '0')).toBeTypeOf('string')
    expect(priceParams('down_percent', '95')).toBeTypeOf('string')
    expect(priceParams('up_percent', '301')).toBeTypeOf('string')
    expect(priceParams('set', '-1')).toBeTypeOf('string')
  })
})

describe('groupProblem', () => {
  const g = (min: number, names: string[], name = 'Tamanho') => ({ name, min_select: min, max_select: 1, product_addons: names.map((n) => ({ name: n })) })
  it('aceita grupos válidos e ignora grupos sem nome (não são salvos)', () => {
    expect(groupProblem([g(1, ['P', 'M']), g(0, ['Bacon'], 'Extras'), g(3, [], '')])).toBeNull()
  })
  it('recusa grupo obrigatório com menos opções do que o mínimo', () => {
    expect(groupProblem([g(2, ['P', ''])])).toMatch(/mínimo \(2\)/)
  })
  it('recusa grupo sem opções', () => {
    expect(groupProblem([g(0, ['  '])])).toMatch(/pelo menos uma opção/)
  })
})
