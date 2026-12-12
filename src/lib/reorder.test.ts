import { describe, expect, it } from 'vitest'
import { cartKeyOf, linesFromCart, mergeIntoCart, rebuildLines, sanitizeLines, type ReorderLine, type ReorderMenu } from './reorder'
import { addDeviceOrder, deviceStores, findDeviceOrder, readDeviceOrders, reorderHref, DEVICE_ORDERS_KEY } from './deviceOrders'

// Identificadores de teste (formato uuid); nada aqui vai para o servidor.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const P1 = id(1), P2 = id(2), P3 = id(3), C1 = id(10), G1 = id(20), G2 = id(21), A1 = id(30), A2 = id(31), A3 = id(32), A4 = id(33)

const menu = (over: Partial<ReorderMenu> = {}): ReorderMenu => ({
  products: [
    { id: P1, category_id: null, name: 'Pizza', description: null, price: 40, final_price: 40, image_path: null, is_featured: false, out_of_stock: false,
      addon_groups: [
        { id: G1, name: 'Borda', min_select: 1, max_select: 1, addons: [{ id: A1, name: 'Catupiry', price: 8 }, { id: A2, name: 'Cheddar', price: 6 }] },
        { id: G2, name: 'Extras', min_select: 0, max_select: 3, addons: [{ id: A3, name: 'Bacon', price: 5 }] },
      ] },
    { id: P2, category_id: null, name: 'Refri', description: null, price: 8, final_price: 7, image_path: null, is_featured: false, out_of_stock: false, addon_groups: [] },
    { id: P3, category_id: null, name: 'Pudim', description: null, price: 12, final_price: 12, image_path: null, is_featured: false, out_of_stock: true, addon_groups: [] },
  ],
  combos: [{ id: C1, name: 'Combo Família', price: 99.9 }],
  combosEnabled: true,
  ...over,
})
const line = (o: Partial<ReorderLine>): ReorderLine => ({ name: 'X', unit: 0, quantity: 1, addon_ids: [], addon_names: [], notes: '', ...o })

describe('sanitizeLines', () => {
  it('aceita itens íntegros e descarta os adulterados', () => {
    const ok = { product_id: P1, name: 'Pizza', unit: 48, quantity: 2, addon_ids: [A1], addon_names: ['Catupiry'], notes: 'sem cebola' }
    const out = sanitizeLines([
      ok,
      { ...ok, product_id: 'x' },                       // id inválido
      { ...ok, combo_id: C1 },                          // produto e combo ao mesmo tempo
      { ...ok, quantity: 0 }, { ...ok, quantity: 1.5 }, { ...ok, quantity: 100 },
      { ...ok, unit: -1 }, { ...ok, unit: Infinity }, { ...ok, unit: '48' },
      { ...ok, addon_ids: [A1, A1] },                   // opção repetida
      { ...ok, notes: 'x'.repeat(301) },
      { ...ok, name: '' }, { ...ok, name: 'x'.repeat(121) },
      { combo_id: C1, name: 'Combo', unit: 99.9, quantity: 1, addon_ids: [A1], addon_names: ['a'], notes: '' }, // combo com opção
      null, 'texto', 42, [ok],
    ])
    expect(out).toEqual([ok])
  })
  it('sem itens válidos devolve undefined; nomes de opções desalinhados viram vazios', () => {
    expect(sanitizeLines('nada')).toBeUndefined()
    expect(sanitizeLines([{ foo: 1 }])).toBeUndefined()
    const [l] = sanitizeLines([{ product_id: P1, name: 'Pizza', unit: 48, quantity: 1, addon_ids: [A1], addon_names: [], notes: '' }])!
    expect(l.addon_names).toEqual([''])
  })
  it('limita a quantidade de linhas', () => {
    const many = Array.from({ length: 80 }, () => ({ product_id: P2, name: 'Refri', unit: 7, quantity: 1, addon_ids: [], addon_names: [], notes: '' }))
    expect(sanitizeLines(many)).toHaveLength(50)
  })
})

describe('rebuildLines', () => {
  it('mantém o que existe, com o preço de agora', () => {
    const r = rebuildLines([
      line({ product_id: P1, name: 'Pizza', unit: 48, quantity: 2, addon_ids: [A1, A3], addon_names: ['Catupiry', 'Bacon'] }),
      line({ product_id: P2, name: 'Refri', unit: 8 }),
      line({ combo_id: C1, name: 'Combo Família', unit: 99.9 }),
    ], menu())
    expect(r.lines.map((l) => [l.name, l.unit, l.quantity])).toEqual([['Pizza', 53, 2], ['Refri', 7, 1], ['Combo Família', 99.9, 1]])
    expect(r.changes).toEqual([
      { kind: 'price', name: 'Pizza', from: 48, to: 53 },
      { kind: 'price', name: 'Refri', from: 8, to: 7 },
    ])
  })
  it('avisa o que saiu, está esgotado ou precisa escolher opções de novo', () => {
    const r = rebuildLines([
      line({ product_id: id(99), name: 'Calzone' }),
      line({ product_id: P3, name: 'Pudim', unit: 12 }),
      line({ product_id: P1, name: 'Pizza', unit: 40, addon_ids: [A4], addon_names: ['Borda antiga'] }), // a borda obrigatória sumiu
      line({ product_id: P1, name: 'Pizza', unit: 54, addon_ids: [A1, A2] }),                          // 2 bordas, máximo 1
      line({ combo_id: id(98), name: 'Combo antigo' }),
    ], menu())
    expect(r.lines).toEqual([])
    expect(r.changes).toEqual([
      { kind: 'gone', name: 'Calzone' }, { kind: 'sold_out', name: 'Pudim' },
      { kind: 'options', name: 'Pizza' }, { kind: 'options', name: 'Pizza' }, { kind: 'gone', name: 'Combo antigo' },
    ])
  })
  it('opção opcional que saiu: o item segue sem ela', () => {
    const r = rebuildLines([line({ product_id: P1, name: 'Pizza', unit: 53, addon_ids: [A1, A4], addon_names: ['Catupiry', 'Cebola extra'] })], menu())
    expect(r.lines[0]).toMatchObject({ unit: 48, addon_ids: [A1], addon_names: ['Catupiry'] })
    expect(r.changes).toEqual([{ kind: 'addon_gone', name: 'Pizza', addon: 'Cebola extra' }, { kind: 'price', name: 'Pizza', from: 53, to: 48 }])
  })
  it('combos desligados na loja: combo some', () => {
    expect(rebuildLines([line({ combo_id: C1, name: 'Combo Família', unit: 99.9 })], menu({ combosEnabled: false })).changes)
      .toEqual([{ kind: 'gone', name: 'Combo Família' }])
  })
})

describe('mergeIntoCart', () => {
  it('soma ao carrinho sem apagar nada, até 99 por linha', () => {
    const a = line({ product_id: P2, name: 'Refri', unit: 7, quantity: 98 })
    const cart = [{ ...line({ product_id: P1, name: 'Pizza', unit: 48, addon_ids: [A1] }), key: cartKeyOf({ product_id: P1, addon_ids: [A1], notes: '' }) },
      { ...a, key: cartKeyOf(a) }]
    const out = mergeIntoCart(cart, [line({ product_id: P2, name: 'Refri', unit: 7, quantity: 5 }), line({ combo_id: C1, name: 'Combo', unit: 99.9 })])
    expect(out.map((l) => [l.name, l.quantity])).toEqual([['Pizza', 1], ['Refri', 99], ['Combo', 1]])
    expect(cart[1].quantity).toBe(98) // não altera o original
  })
  it('linesFromCart guarda só os campos necessários', () => {
    expect(linesFromCart([{ product_id: P2, name: 'Refri', unit: 7, quantity: 2, addon_ids: [], addon_names: [], notes: '' }]))
      .toEqual([{ product_id: P2, name: 'Refri', unit: 7, quantity: 2, addon_ids: [], addon_names: [], notes: '' }])
  })
})

describe('histórico do aparelho com itens', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m } }
  const T1 = id(501), T2 = id(502), T3 = id(503)
  const order = (token: string, slug: string, at: string, items?: unknown) => ({ token, number: 1, store_slug: slug, store_name: slug.toUpperCase(), placed_at: at, total: 10, fulfillment: 'pickup', ...(items ? { items } : {}) })

  it('itens adulterados são descartados, mas o pedido continua na lista', () => {
    const s = mem()
    s.setItem(DEVICE_ORDERS_KEY, JSON.stringify([order(T1, 'loja-a', '2026-12-10T10:00:00Z', [{ product_id: '<script>', name: 'x', unit: 1, quantity: 1, addon_ids: [] }]), order(T2, 'loja-a', '2026-12-09T10:00:00Z', 'lixo')]))
    const list = readDeviceOrders(s)
    expect(list).toHaveLength(2)
    expect(list.every((o) => o.items === undefined)).toBe(true)
  })
  it('lojas do aparelho, da mais recente; repetir usa o último pedido com itens', () => {
    const s = mem()
    const items = [{ product_id: P2, name: 'Refri', unit: 7, quantity: 1, addon_ids: [], addon_names: [], notes: '' }]
    addDeviceOrder(order(T1, 'loja-a', '2026-12-08T10:00:00Z', items) as never, s)
    addDeviceOrder(order(T2, 'loja-b', '2026-12-09T10:00:00Z', items) as never, s)
    addDeviceOrder(order(T3, 'loja-a', '2026-12-10T10:00:00Z') as never, s) // pedido antigo, sem itens
    const st = deviceStores(readDeviceOrders(s))
    expect(st.map((x) => [x.slug, x.count, x.last.token, x.repeat?.token])).toEqual([['loja-a', 2, T3, T1], ['loja-b', 1, T2, T2]])
    expect(findDeviceOrder(T1, 'loja-a', s)?.items).toEqual(items)
    expect(findDeviceOrder(T1, 'loja-b', s)).toBeUndefined() // o token tem de ser da mesma loja
    expect(reorderHref({ store_slug: 'loja-a', token: T1 })).toBe(`/loja-a?repetir=${T1}`)
  })
})

describe('esgotado hoje no "Pedir de novo"', () => {
  it('produto e combo esgotados hoje ficam de fora com aviso próprio', () => {
    const m = menu({
      products: menu().products.map((p) => p.id === P2 ? { ...p, out_of_stock: true, sold_out_today: true } : p),
      combos: [{ id: C1, name: 'Combo Família', price: 99.9, sold_out_today: true }],
    })
    const r = rebuildLines([line({ product_id: P2, name: 'Refri', unit: 7 }), line({ combo_id: C1, name: 'Combo Família', unit: 99.9 }),
      line({ product_id: P1, name: 'Pizza', unit: 48, addon_ids: [A1], addon_names: ['Catupiry'] })], m)
    expect(r.lines.map((l) => l.name)).toEqual(['Pizza'])
    expect(r.changes).toEqual([{ kind: 'sold_out', name: 'Refri', today: true }, { kind: 'sold_out', name: 'Combo Família', today: true }])
  })
  it('esgotado por estoque continua com o aviso de antes', () => {
    const r = rebuildLines([line({ product_id: P3, name: 'Pudim', unit: 12 })], menu())
    expect(r.changes).toEqual([{ kind: 'sold_out', name: 'Pudim' }])
  })
})
