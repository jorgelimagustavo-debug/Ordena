import { describe, expect, it } from 'vitest'
import { priceField, reviewBlockers, type ReviewSummary } from './importReview'

const s = (o: Partial<ReviewSummary> = {}): ReviewSummary => ({ create: 3, update: 0, missing_price: 0, unconfirmed_duplicates: 0, invalid_updates: 0,
  fits_products: true, fits_categories: true, ready: false, ...o })

describe('reviewBlockers', () => {
  it('pronto: nada a dizer', () => { expect(reviewBlockers(s({ ready: true, missing_price: 2 }))).toEqual([]) })
  it('preço faltando, no singular e no plural', () => {
    expect(reviewBlockers(s({ missing_price: 1 }))).toEqual(['preencha o preço de 1 item ou marque "Ignorar"'])
    expect(reviewBlockers(s({ missing_price: 2 }))[0]).toBe('preencha o preço de 2 itens ou marque "Ignorar"')
  })
  it('duplicados, atualização inválida, limites e nada marcado', () => {
    expect(reviewBlockers(s({ unconfirmed_duplicates: 1, invalid_updates: 2, fits_products: false, fits_categories: false, create: 0 }))).toEqual([
      'confira os itens duplicados', 'escolha outra opção para 2 itens marcado(s) para atualizar um produto que não existe mais', 'ignore alguns itens para caber no limite de produtos do plano',
      'o limite de categorias do plano foi atingido', 'marque ao menos um item para criar ou atualizar'])
  })
  it('não repete as frases do resumo usadas pelos testes de tela', () => {
    expect(reviewBlockers(s({ missing_price: 2, unconfirmed_duplicates: 1 })).join(' ')).not.toMatch(/produtos precisam de preço|revise os itens marcados como duplicados/)
  })
})

describe('priceField', () => {
  it('sempre com centavos e vírgula', () => {
    expect(priceField(34.9)).toBe('34,90'); expect(priceField(9.5)).toBe('9,50'); expect(priceField(4)).toBe('4,00'); expect(priceField(null)).toBe('')
  })
})
