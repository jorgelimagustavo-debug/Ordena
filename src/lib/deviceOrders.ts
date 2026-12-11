// Pedidos feitos NESTE aparelho (Fase H.5). Ficam só no armazenamento local do navegador: não há conta de
// consumidor no ORDENA. Guardamos o mínimo para achar o pedido de novo (o token público do acompanhamento)
// e para mostrar algo sem conexão. O andamento real vem sempre do servidor (get_order_public).

export const DEVICE_ORDERS_KEY = 'ordena:pedidos'
export const DEVICE_ORDERS_MAX = 30

export interface DeviceOrder {
  /** Token público do acompanhamento (/pedido/:token). */
  token: string
  number: number
  store_slug: string
  store_name: string
  /** Quando o pedido foi feito neste aparelho (ISO). */
  placed_at: string
  /** Valor mostrado na confirmação; o atualizado vem do servidor. */
  total: number
  fulfillment: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storage = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** Só aceita entradas íntegras (o armazenamento local pode ter sido editado à mão ou estar corrompido). */
export function isDeviceOrder(v: unknown): v is DeviceOrder {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return typeof o.token === 'string' && UUID_RE.test(o.token)
    && Number.isInteger(o.number) && (o.number as number) > 0
    && typeof o.store_slug === 'string' && SLUG_RE.test(o.store_slug)
    && typeof o.store_name === 'string' && o.store_name.trim() !== '' && o.store_name.length <= 120
    && typeof o.placed_at === 'string' && !Number.isNaN(Date.parse(o.placed_at))
    && typeof o.total === 'number' && Number.isFinite(o.total) && o.total >= 0
    && typeof o.fulfillment === 'string' && o.fulfillment.length <= 20
}

/** Pedidos deste aparelho, do mais recente para o mais antigo. */
export function readDeviceOrders(s: Store | null = storage()): DeviceOrder[] {
  if (!s) return []
  try {
    const raw: unknown = JSON.parse(s.getItem(DEVICE_ORDERS_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    return raw.filter(isDeviceOrder).filter((o) => !seen.has(o.token) && !!seen.add(o.token))
      .sort((a, b) => Date.parse(b.placed_at) - Date.parse(a.placed_at))
  } catch { return [] }
}

function write(list: DeviceOrder[], s: Store | null) {
  if (!s) return
  try {
    if (list.length) s.setItem(DEVICE_ORDERS_KEY, JSON.stringify(list)); else s.removeItem(DEVICE_ORDERS_KEY)
  } catch { /* armazenamento cheio ou bloqueado: o pedido continua no servidor e no link */ }
}

/** Registra um pedido recém-feito (sem duplicar; guarda no máximo os 30 mais recentes). */
export function addDeviceOrder(order: DeviceOrder, s: Store | null = storage()): void {
  if (!isDeviceOrder(order)) return
  const list = [order, ...readDeviceOrders(s).filter((o) => o.token !== order.token)]
  write(list.slice(0, DEVICE_ORDERS_MAX), s)
}

export function removeDeviceOrder(token: string, s: Store | null = storage()): void {
  write(readDeviceOrders(s).filter((o) => o.token !== token), s)
}
