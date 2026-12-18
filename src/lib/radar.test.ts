import { describe, expect, it } from 'vitest'
import { buildAlerts, customerPrice, daySummary, lateOrders, productIssues, topProduct, TOP_MIN_ORDERS, type DayOrder, type RadarProduct } from './radar'

const NOW = new Date('2026-12-18T15:00:00Z').getTime()
const ago = (min: number) => new Date(NOW - min * 60000).toISOString()
const order = (o: Partial<{ id: string; number: number; status: string; fulfillment: string; zone_id: string | null; min: number }>) => ({
  id: o.id ?? `o${o.number ?? 1}`, number: o.number ?? 1, status: o.status ?? 'confirmed', fulfillment: o.fulfillment ?? 'pickup',
  zone_id: o.zone_id ?? null, created_at: ago(o.min ?? 0) })

describe('Radar: pedidos atrasados', () => {
  it('com tempo configurado: atrasa ao passar do horário + estimativa; prioridade alta a partir de 15 min', () => {
    const r = lateOrders([order({ number: 1, min: 39 }), order({ number: 2, min: 41 }), order({ number: 3, min: 56 })], NOW, 40)
    expect(r.map((o) => [o.number, o.level, o.lateBy, o.reason])).toEqual([[3, 'critical', 16, 'estimate'], [2, 'warning', 1, 'estimate']])
  })
  it('região de entrega tem prioridade sobre o tempo da loja', () => {
    const o = order({ number: 7, fulfillment: 'delivery', zone_id: 'z', min: 50 })
    expect(lateOrders([o], NOW, 40, { z: 60 })).toEqual([])
    expect(lateOrders([o], NOW, 40, { z: 45 })[0]).toMatchObject({ number: 7, lateBy: 5, estimate: 45 })
  })
  it('aguardando confirmação há 10 min ou mais conta como atraso (regra da fila), alta a partir de 20 min', () => {
    const r = lateOrders([order({ number: 1, status: 'pending', min: 9 }), order({ number: 2, status: 'pending', min: 12 }),
      order({ number: 3, status: 'pending', min: 25 })], NOW, 45)
    expect(r.map((o) => [o.number, o.level, o.reason])).toEqual([[3, 'critical', 'confirmation'], [2, 'warning', 'confirmation']])
  })
  it('sem tempo configurado: só depois de 60 min em andamento; alta a partir de 2 h', () => {
    const r = lateOrders([order({ number: 1, min: 59 }), order({ number: 2, min: 61 }), order({ number: 3, min: 130 })], NOW, null)
    expect(r.map((o) => [o.number, o.level, o.reason])).toEqual([[3, 'critical', 'no_estimate'], [2, 'warning', 'no_estimate']])
  })
  it('concluídos e cancelados nunca entram; tempo 0 ou inválido não é estimativa', () => {
    expect(lateOrders([order({ status: 'delivered', min: 300 }), order({ status: 'cancelled', min: 300 })], NOW, 30)).toEqual([])
    expect(lateOrders([order({ min: 45 })], NOW, 0)).toEqual([])
  })
})

const prod = (o: Partial<RadarProduct> = {}): RadarProduct => ({ id: 'p', name: 'Pizza', description: 'Molho e queijo', price: 40,
  image_path: 't/x.jpg', is_active: true, sold_out_until: null, track_stock: false, stock_qty: 0, product_addon_groups: [], ...o })

describe('Radar: produtos', () => {
  it('produto completo e disponível não gera alerta', () => {
    expect(productIssues([prod()], NOW, { inventory: true })).toEqual([])
  })
  it('preço zero é prioridade alta; tamanho obrigatório com preço não conta como sem preço', () => {
    const sized = prod({ id: 's', name: 'Pizza G', price: 0, product_addon_groups: [{ min_select: 1, product_addons: [{ price: 35, is_active: true }, { price: 45, is_active: true }] }] })
    expect(customerPrice(sized)).toBe(35)
    const onlyInactive = prod({ id: 'i', name: 'Açaí', price: 0, product_addon_groups: [{ min_select: 1, product_addons: [{ price: 20, is_active: false }] }] })
    const r = productIssues([prod({ id: 'z', name: 'Refri', price: 0 }), sized, onlyInactive], NOW, { inventory: true })
    expect(r.map((p) => [p.name, p.level, p.missing])).toEqual([['Açaí', 'critical', ['price']], ['Refri', 'critical', ['price']]])
  })
  it('sem descrição e sem foto (texto em branco conta como vazio)', () => {
    expect(productIssues([prod({ description: '  ', image_path: null })], NOW, { inventory: true })[0])
      .toMatchObject({ level: 'info', unavailable: null, missing: ['description', 'image'] })
  })
  it('esgotado hoje só enquanto vale; estoque zerado só com o recurso de estoque no plano', () => {
    expect(productIssues([prod({ sold_out_until: ago(-60) })], NOW, { inventory: true })[0]).toMatchObject({ unavailable: 'sold_out_today', level: 'warning' })
    expect(productIssues([prod({ sold_out_until: ago(5) })], NOW, { inventory: true })).toEqual([])
    expect(productIssues([prod({ track_stock: true, stock_qty: 0 })], NOW, { inventory: true })[0]).toMatchObject({ unavailable: 'out_of_stock' })
    expect(productIssues([prod({ track_stock: true, stock_qty: 0 })], NOW, { inventory: false })).toEqual([])
    expect(productIssues([prod({ track_stock: true, stock_qty: '2.000' })], NOW, { inventory: true })).toEqual([])
  })
  it('desativado é informativo e não cobra foto/descrição/preço', () => {
    expect(productIssues([prod({ is_active: false, price: 0, image_path: null })], NOW, { inventory: true })[0])
      .toEqual({ id: 'p', name: 'Pizza', level: 'info', unavailable: 'inactive', missing: [] })
  })
})

const day = (status: string, total: number, items: DayOrder['order_items'] = []): DayOrder => ({ status, total, created_at: ago(30), order_items: items })

describe('Radar: resumo do dia', () => {
  it('recebidos incluem cancelados; faturamento é a mesma conta do Resumo do dia (sem cancelados)', () => {
    const s = daySummary([day('delivered', 50), day('delivered', '30.5' as unknown as number), day('preparing', 20), day('cancelled', 99)])
    expect(s).toMatchObject({ received: 4, cancelled: 1, completed: 2, open: 1, revenue: 100.5, avgTicket: 33.5 })
  })
  it('mais vendido por quantidade, sem cancelados, só com pedidos suficientes', () => {
    const p = (id: string | null, name: string, quantity: number) => ({ product_id: id, name, quantity })
    const orders = [day('delivered', 1, [p('a', 'Pizza', 2), p('b', 'Refri', 1)]), day('delivered', 1, [p('b', 'Refri', 2)]),
      day('preparing', 1, [p('a', 'Pizza', 1)]), day('cancelled', 1, [p('b', 'Refri', 10)])]
    expect(daySummary(orders).top).toEqual({ name: 'Pizza', quantity: 3, tied: ['Refri'] })
    expect(daySummary(orders.slice(0, TOP_MIN_ORDERS - 1)).top).toBeNull()
  })
  it('item sem produto (excluído depois) agrupa pelo nome gravado', () => {
    expect(topProduct([day('delivered', 1, [{ product_id: null, name: 'X-Burger ', quantity: 1 }, { product_id: null, name: 'x-burger', quantity: 2 }])]))
      .toEqual({ name: 'X-Burger ', quantity: 3, tied: [] })
  })
  it('dia sem pedidos: tudo zero e sem mais vendido', () => {
    expect(daySummary([])).toEqual({ received: 0, cancelled: 0, completed: 0, open: 0, revenue: 0, avgTicket: 0, top: null })
  })
})

describe('Radar: alertas', () => {
  it('agrupa por prioridade e respeita o que a pessoa pode ver (null = sem permissão)', () => {
    const late = lateOrders([order({ number: 1, min: 70 }), order({ number: 2, min: 45 })], NOW, 40)
    const issues = productIssues([prod({ id: 'a', name: 'A', price: 0 }), prod({ id: 'b', name: 'B', image_path: null }),
      prod({ id: 'c', name: 'C', is_active: false })], NOW, { inventory: true })
    expect(buildAlerts(late, issues).map((a) => [a.key, a.level, a.count])).toEqual([
      ['orders-critical', 'critical', 1], ['products-price', 'critical', 1], ['orders-late', 'warning', 1],
      ['products-image', 'info', 1], ['products-inactive', 'info', 1]])
    expect(buildAlerts(null, issues).every((a) => a.target === 'products')).toBe(true)
    expect(buildAlerts(late, null).every((a) => a.target === 'orders')).toBe(true)
    expect(buildAlerts([], [])).toEqual([])
  })
})
