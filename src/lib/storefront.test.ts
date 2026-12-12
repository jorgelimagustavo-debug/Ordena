import { describe, expect, it } from 'vitest'
import { bestSellers, displayPrice, etaLabel, hasPromo, matches, normalize, onColor, optionPrice, todayHours, type SfProduct } from './storefront'

const p = (o: Partial<SfProduct> = {}): SfProduct => ({ id: 'p', category_id: null, name: 'Pizza Calabresa', description: 'Molho, mussarela e cebola',
  price: 40, final_price: 40, image_path: null, is_featured: false, out_of_stock: false, addon_groups: [], ...o })

describe('loja: preço exibido', () => {
  it('sem opções obrigatórias: preço final', () => {
    expect(displayPrice(p())).toEqual({ value: 40, from: false })
    expect(displayPrice(p({ addon_groups: [{ id: 'g', name: 'Extras', min_select: 0, max_select: 3, addons: [{ id: 'a', name: 'Bacon', price: 5 }] }] }))).toEqual({ value: 40, from: false })
  })
  it('tamanho obrigatório com preços diferentes: "a partir de" com o menor', () => {
    expect(displayPrice(p({ price: 0, final_price: 0, addon_groups: [{ id: 'g', name: 'Tamanho', min_select: 1, max_select: 1,
      addons: [{ id: 'm', name: 'Média', price: 45 }, { id: 'p', name: 'Pequena', price: 35 }, { id: 'g', name: 'Grande', price: 55 }] }] })))
      .toEqual({ value: 35, from: true })
  })
  it('obrigatório com preços iguais: valor exato', () => {
    expect(displayPrice(p({ addon_groups: [{ id: 'g', name: 'Molho', min_select: 1, max_select: 1, addons: [{ id: 'a', name: 'A', price: 0 }, { id: 'b', name: 'B', price: 0 }] }] })))
      .toEqual({ value: 40, from: false })
  })
  it('obrigatório de 2 escolhas soma as 2 mais baratas', () => {
    expect(displayPrice(p({ final_price: 10, addon_groups: [{ id: 'g', name: 'Sabores', min_select: 2, max_select: 2,
      addons: [{ id: 'a', name: 'A', price: 3 }, { id: 'b', name: 'B', price: 1 }, { id: 'c', name: 'C', price: 2 }] }] }))).toEqual({ value: 13, from: true })
  })
  it('promoção', () => {
    expect(hasPromo(p({ final_price: 30 }))).toBe(true)
    expect(hasPromo(p())).toBe(false)
  })
})

describe('loja: busca', () => {
  it('ignora acentos e maiúsculas, busca na descrição, várias palavras', () => {
    expect(normalize('Água Pão')).toBe('agua pao')
    expect(matches(p({ name: 'Pão de Queijo' }), 'pao')).toBe(true)
    expect(matches(p(), 'CEBOLA')).toBe(true)
    expect(matches(p(), 'calabresa cebola')).toBe(true)
    expect(matches(p(), 'frango')).toBe(false)
    expect(matches(p(), '  ')).toBe(true)
  })
})

describe('loja: mais vendidos', () => {
  it('mantém a ordem do servidor e ignora produtos fora do cardápio', () => {
    const list = [p({ id: 'a' }), p({ id: 'b' }), p({ id: 'c' })]
    expect(bestSellers(['c', 'x', 'a'], list).map((x) => x.id)).toEqual(['c', 'a'])
    expect(bestSellers(undefined, list)).toEqual([])
  })
})

describe('loja: horário de hoje', () => {
  const h = { tue: [['18:00', '23:00']] as [string, string][], wed: [['11:00', '14:00'], ['18:00', '23:30']] as [string, string][] }
  it('terça (fuso de São Paulo)', () => expect(todayHours(h, new Date('2026-12-08T15:00:00Z'))).toBe('Hoje: 18h às 23h'))
  it('quarta com dois turnos', () => expect(todayHours(h, new Date('2026-12-09T15:00:00Z'))).toBe('Hoje: 11h às 14h e 18h às 23h30'))
  it('domingo fechado', () => expect(todayHours(h, new Date('2026-12-13T15:00:00Z'))).toBe('Hoje: fechado'))
  it('vira o dia pelo fuso: 01h UTC de quarta ainda é terça em SP', () => expect(todayHours(h, new Date('2026-12-09T01:00:00Z'))).toBe('Hoje: 18h às 23h'))
  it('sem horários cadastrados', () => expect(todayHours({})).toBeNull())
})

describe('loja: cores e tempo', () => {
  it('texto legível sobre a cor da marca', () => {
    expect(onColor('#E4572E')).toBe('#ffffff')
    expect(onColor('#1c1917')).toBe('#ffffff')
    expect(onColor('#FFE066')).toBe('#1c1917')
    expect(onColor('xx')).toBe('#ffffff')
  })
  it('faixa de tempo', () => {
    expect(etaLabel(40)).toBe('30–45 min')
    expect(etaLabel(15)).toBe('15 min')
    expect(etaLabel(0)).toBeNull()
  })
})

describe('optionPrice', () => {
  const fmt = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
  it('tamanho obrigatório em produto de preço base zero mostra o preço, não acréscimo', () => {
    expect(optionPrice({ final_price: 0 }, { min_select: 1 }, 35, fmt)).toBe('R$ 35,00')
  })
  it('acréscimo quando o produto tem preço base ou o grupo é opcional', () => {
    expect(optionPrice({ final_price: 28 }, { min_select: 1 }, 5, fmt)).toBe('+ R$ 5,00')
    expect(optionPrice({ final_price: 0 }, { min_select: 0 }, 8, fmt)).toBe('+ R$ 8,00')
  })
  it('opção grátis fica sem texto', () => {
    expect(optionPrice({ final_price: 0 }, { min_select: 1 }, 0, fmt)).toBe('')
  })
})

describe('escolha de opções (vitrine e mesa)', () => {
  const one = { id: 'g1', max_select: 1 }, two = { id: 'g2', max_select: 2 }
  it('grupo de 1 troca; demais marcam até o máximo e desmarcam', async () => {
    const { toggleChoice } = await import('./storefront')
    let c = toggleChoice({}, one, 'a'); c = toggleChoice(c, one, 'b')
    expect(c.g1).toEqual(['b'])
    c = toggleChoice(c, two, 'x'); c = toggleChoice(c, two, 'y'); c = toggleChoice(c, two, 'z')
    expect(c.g2).toEqual(['x', 'y'])
    expect(toggleChoice(c, two, 'x').g2).toEqual(['y'])
  })
  it('grupo obrigatório pendente', async () => {
    const { missingGroup } = await import('./storefront')
    const groups = [{ id: 'g1', name: 'Massa', min_select: 1, max_select: 1, addons: [] }, { id: 'g2', name: 'Extras', min_select: 0, max_select: 3, addons: [] }]
    expect(missingGroup(groups, {})?.name).toBe('Massa')
    expect(missingGroup(groups, { g1: ['a'] })).toBeUndefined()
  })
})
