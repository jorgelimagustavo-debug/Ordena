import { describe, expect, it } from 'vitest'
import { addDeviceOrder, DEVICE_ORDERS_KEY, DEVICE_ORDERS_MAX, isDeviceOrder, readDeviceOrders, removeDeviceOrder, type DeviceOrder } from './deviceOrders'

const mem = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}
const tok = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const o = (n: number, extra: Partial<DeviceOrder> = {}): DeviceOrder => ({
  token: tok(n), number: n, store_slug: 'loja-a', store_name: 'Loja A', placed_at: new Date(2026, 0, 1, 12, n).toISOString(),
  total: 10 * n, fulfillment: 'delivery', ...extra,
})

describe('pedidos deste aparelho', () => {
  it('vazio quando não há nada salvo ou o armazenamento falha', () => {
    expect(readDeviceOrders(mem())).toEqual([])
    expect(readDeviceOrders(null)).toEqual([])
    const s = mem(); s.setItem(DEVICE_ORDERS_KEY, '{quebrado')
    expect(readDeviceOrders(s)).toEqual([])
    s.setItem(DEVICE_ORDERS_KEY, '{"a":1}')
    expect(readDeviceOrders(s)).toEqual([])
  })
  it('adiciona, ordena do mais recente e não duplica', () => {
    const s = mem()
    addDeviceOrder(o(1), s); addDeviceOrder(o(3), s); addDeviceOrder(o(2), s); addDeviceOrder(o(3, { total: 99 }), s)
    const list = readDeviceOrders(s)
    expect(list.map((x) => x.number)).toEqual([3, 2, 1])
    expect(list[0].total).toBe(99)
  })
  it(`guarda no máximo ${DEVICE_ORDERS_MAX}`, () => {
    const s = mem()
    for (let i = 1; i <= DEVICE_ORDERS_MAX + 5; i++) addDeviceOrder(o(i, { placed_at: new Date(2026, 0, 1, 0, i).toISOString() }), s)
    const list = readDeviceOrders(s)
    expect(list).toHaveLength(DEVICE_ORDERS_MAX)
    expect(list[0].number).toBe(DEVICE_ORDERS_MAX + 5)
  })
  it('remove só o pedido escolhido e apaga a chave quando esvazia', () => {
    const s = mem()
    addDeviceOrder(o(1), s); addDeviceOrder(o(2), s)
    removeDeviceOrder(tok(1), s)
    expect(readDeviceOrders(s).map((x) => x.number)).toEqual([2])
    removeDeviceOrder(tok(2), s)
    expect(s.m.has(DEVICE_ORDERS_KEY)).toBe(false)
  })
  it('ignora entradas adulteradas ou incompletas', () => {
    expect(isDeviceOrder(o(1))).toBe(true)
    for (const bad of [{ token: 'abc' }, { number: 0 }, { number: 1.5 }, { store_slug: '../x' }, { store_name: '' }, { placed_at: 'ontem' }, { total: -1 }, { total: Number.NaN }]) {
      expect(isDeviceOrder({ ...o(1), ...bad })).toBe(false)
    }
    const s = mem()
    s.setItem(DEVICE_ORDERS_KEY, JSON.stringify([o(1), { ...o(2), token: '<script>' }, null, 'x']))
    expect(readDeviceOrders(s).map((x) => x.number)).toEqual([1])
    addDeviceOrder({ ...o(5), store_slug: 'Loja Inválida' }, s)
    expect(readDeviceOrders(s)).toHaveLength(1)
  })
})
