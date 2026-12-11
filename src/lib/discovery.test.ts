import { describe, expect, it } from 'vitest'
import { categoriesOf, citiesOf, matchesStore, placeLabel, segmentLabel, sortStores, storeFacts, type PublicStore } from './discovery'

const base: PublicStore = { slug: 'a', name: 'Loja A', segment: 'pizzaria', description: null, logo_path: null, cover_path: null,
  neighborhood: null, city: null, state: null, is_open: true, estimated_minutes: null, accepts_delivery: true, accepts_pickup: false }
const s = (o: Partial<PublicStore>): PublicStore => ({ ...base, ...o })

describe('descoberta de lojas', () => {
  it('categorias só com lojas existentes, na ordem oficial e com contagem real', () => {
    const cats = categoriesOf([s({ segment: 'sorveteria' }), s({ segment: 'pizzaria' }), s({ segment: 'pizzaria' }), s({ segment: null })])
    expect(cats).toEqual([
      { segment: 'pizzaria', label: 'Pizzarias', count: 2 },
      { segment: 'sorveteria', label: 'Sorveterias', count: 1 },
      { segment: 'outro', label: 'Outros', count: 1 },
    ])
    expect(categoriesOf([])).toEqual([])
  })
  it('rótulos', () => {
    expect(segmentLabel('hamburgueria')).toBe('Hamburgueria')
    expect(segmentLabel(null, true)).toBe('Outros')
  })
  it('local só com o que foi cadastrado', () => {
    expect(placeLabel(s({ neighborhood: 'Centro', city: 'Curitiba', state: 'PR' }))).toBe('Centro · Curitiba – PR')
    expect(placeLabel(s({ city: 'Curitiba' }))).toBe('Curitiba')
    expect(placeLabel(s({}))).toBeNull()
  })
  it('cidades únicas e ordenadas', () => {
    expect(citiesOf([s({ city: 'Lapa', state: 'PR' }), s({ city: 'Curitiba', state: 'PR' }), s({ city: 'Lapa', state: 'PR' }), s({})]))
      .toEqual(['Curitiba – PR', 'Lapa – PR'])
  })
  it('busca sem acento por nome, tipo e cidade', () => {
    const x = s({ name: 'Pizzaria Massa Sul', city: 'São José' })
    expect(matchesStore(x, 'massa')).toBe(true)
    expect(matchesStore(x, 'pizzarias')).toBe(true)
    expect(matchesStore(x, 'sao jose')).toBe(true)
    expect(matchesStore(x, 'sorvete')).toBe(false)
    expect(matchesStore(x, '  ')).toBe(true)
  })
  it('abertas primeiro, depois por nome', () => {
    const r = sortStores([s({ name: 'B', is_open: false }), s({ name: 'C' }), s({ name: 'A' })])
    expect(r.map((x) => x.name)).toEqual(['A', 'C', 'B'])
  })
  it('fatos do cartão: tempo só com entrega, nunca nota nem distância', () => {
    expect(storeFacts(s({ estimated_minutes: 40, accepts_pickup: true }))).toEqual(['30–45 min', 'Entrega e retirada'])
    expect(storeFacts(s({ estimated_minutes: 40, accepts_delivery: false, accepts_pickup: true }))).toEqual(['Retirada no local'])
    expect(storeFacts(s({ accepts_delivery: false }))).toEqual([])
  })
})
