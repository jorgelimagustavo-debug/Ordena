// Pedidos feitos NESTE aparelho (Fase H.5). Ficam só no armazenamento local do navegador: não há conta de
// consumidor no ORDENA. Guardamos o mínimo para achar o pedido de novo (o token público do acompanhamento)
// e para mostrar algo sem conexão. O andamento real vem sempre do servidor (get_order_public).
// Os itens (opcionais) servem só ao "Pedir de novo" e são sempre limpos na leitura (sanitizeLines).
import { sanitizeLines, type ReorderLine } from './reorder'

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
  /** Itens no momento do envio, para "Pedir de novo". Pedidos antigos não têm. */
  items?: ReorderLine[]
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
      .map(clean)
      .sort((a, b) => Date.parse(b.placed_at) - Date.parse(a.placed_at))
  } catch { return [] }
}

/** Só os campos conhecidos; itens inválidos ou adulterados são descartados (o pedido continua na lista). */
function clean(o: DeviceOrder): DeviceOrder {
  const items = sanitizeLines((o as { items?: unknown }).items)
  return { token: o.token, number: o.number, store_slug: o.store_slug, store_name: o.store_name.trim(), placed_at: o.placed_at,
    total: o.total, fulfillment: o.fulfillment, ...(items ? { items } : {}) }
}

/** Pedido mais recente deste aparelho com o token e a loja informados (para o "Pedir de novo"). */
export function findDeviceOrder(token: string, slug: string, s: Store | null = storage()): DeviceOrder | undefined {
  return readDeviceOrders(s).find((o) => o.token === token && o.store_slug === slug)
}

export interface DeviceStore {
  slug: string
  name: string
  /** Pedido mais recente nesta loja. */
  last: DeviceOrder
  /** Pedido mais recente com itens guardados (pode "pedir de novo"). */
  repeat?: DeviceOrder
  count: number
}

/** Lojas onde este aparelho já pediu, da mais recente para a mais antiga (só o histórico local). */
export function deviceStores(orders: DeviceOrder[] = readDeviceOrders()): DeviceStore[] {
  const map = new Map<string, DeviceStore>()
  for (const o of orders) { // já vem do mais recente para o mais antigo
    const cur = map.get(o.store_slug)
    if (!cur) map.set(o.store_slug, { slug: o.store_slug, name: o.store_name, last: o, repeat: o.items ? o : undefined, count: 1 })
    else { cur.count++; if (!cur.repeat && o.items) cur.repeat = o }
  }
  return [...map.values()]
}

export const reorderHref = (o: Pick<DeviceOrder, 'store_slug' | 'token'>) => `/${o.store_slug}?repetir=${o.token}`

function write(list: DeviceOrder[], s: Store | null) {
  if (!s) return
  try {
    if (list.length) s.setItem(DEVICE_ORDERS_KEY, JSON.stringify(list)); else s.removeItem(DEVICE_ORDERS_KEY)
  } catch { /* armazenamento cheio ou bloqueado: o pedido continua no servidor e no link */ }
}

/** Registra um pedido recém-feito (sem duplicar; guarda no máximo os 30 mais recentes). */
export function addDeviceOrder(order: DeviceOrder, s: Store | null = storage()): void {
  if (!isDeviceOrder(order)) return
  const list = [clean(order), ...readDeviceOrders(s).filter((o) => o.token !== order.token)]
  write(list.slice(0, DEVICE_ORDERS_MAX), s)
}

export function removeDeviceOrder(token: string, s: Store | null = storage()): void {
  write(readDeviceOrders(s).filter((o) => o.token !== token), s)
}
