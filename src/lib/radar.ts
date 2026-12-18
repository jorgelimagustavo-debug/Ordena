// ORDENA Insight — Radar da operação. Regras puras, sem banco, sem IA e sem dados inventados.
// Os dados de entrada vêm só do que a pessoa já pode ler pela RLS (pedidos com orders.view, produtos com
// products.view) e sempre filtrados pela loja aberta; aqui só se classifica e se conta.
//
// Reaproveita as regras que o painel já usa, para os números baterem entre telas:
//  - atraso: orderTiming/estimateFor (lib/orderQueue), as mesmas da fila de Pedidos e da Cozinha;
//  - vendas do dia: summarize (lib/shiftReport), a mesma conta do "Resumo do dia";
//  - preço que o cliente vê: displayPrice (lib/storefront), o mesmo "a partir de" da vitrine.
import { estimateFor, orderTiming } from './orderQueue'
import { summarize, type ShiftOrder } from './shiftReport'
import { displayPrice } from './storefront'

export type Level = 'critical' | 'warning' | 'info'
export const LEVEL_RANK: Record<Level, number> = { critical: 0, warning: 1, info: 2 }

// ---- Pedidos ---------------------------------------------------------------------------------------------

export const OPEN_STATUSES = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery'] as const

export interface RadarOrder { id: string; number: number; status: string; fulfillment: string; zone_id?: string | null; created_at: string }
export interface LateOrder {
  id: string; number: number; status: string; level: Level
  /** minutos desde o pedido */
  minutes: number
  /** minutos além do tempo estimado configurado (null quando não há estimativa ou é atraso de confirmação) */
  lateBy: number | null
  estimate: number | null
  reason: 'estimate' | 'confirmation' | 'no_estimate'
}

/** A partir de quantos minutos o atraso vira prioridade alta. */
export const CRITICAL = { lateBy: 15, pending: 20, noEstimate: 120 } as const

/**
 * Pedidos em aberto que passaram do tempo: o mesmo "atrasado" da fila de Pedidos (orderTiming).
 *  - com tempo estimado configurado (loja ou região de entrega): passou do horário do pedido + estimativa;
 *  - aguardando confirmação há 10 min ou mais (regra da fila, vale com ou sem estimativa);
 *  - sem estimativa configurada: 60 min ou mais em andamento.
 * Ordem: o mais crítico e o mais antigo primeiro.
 */
export function lateOrders(orders: RadarOrder[], now: number, storeMinutes: number | null | undefined,
  zoneMinutes: Record<string, number | null | undefined> = {}): LateOrder[] {
  const out: LateOrder[] = []
  for (const o of orders) {
    if (!(OPEN_STATUSES as readonly string[]).includes(o.status)) continue
    const estimate = estimateFor(o, storeMinutes, zoneMinutes)
    const t = orderTiming(o.created_at, now, o.status, estimate)
    if (t.urgency !== 'late') continue
    const reason: LateOrder['reason'] = t.lateBy ? 'estimate' : o.status === 'pending' ? 'confirmation' : 'no_estimate'
    const critical = reason === 'estimate' ? (t.lateBy ?? 0) >= CRITICAL.lateBy
      : reason === 'confirmation' ? t.minutes >= CRITICAL.pending : t.minutes >= CRITICAL.noEstimate
    out.push({ id: o.id, number: o.number, status: o.status, level: critical ? 'critical' : 'warning', minutes: t.minutes,
      lateBy: t.lateBy, estimate: t.estimate, reason })
  }
  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.minutes - a.minutes || a.number - b.number)
}

// ---- Produtos --------------------------------------------------------------------------------------------

export interface RadarProduct {
  id: string; name: string; description: string | null; price: number | string; image_path: string | null
  is_active: boolean; sold_out_until?: string | null; track_stock: boolean; stock_qty: number | string
  product_addon_groups?: { min_select: number; product_addons: { price: number | string; is_active: boolean }[] }[]
}
export type Unavailable = 'sold_out_today' | 'out_of_stock' | 'inactive'
export type Missing = 'price' | 'description' | 'image'
export interface ProductIssue { id: string; name: string; level: Level; unavailable: Unavailable | null; missing: Missing[] }

/** Preço que o cliente veria na vitrine (preço + opções obrigatórias mais baratas, só as ativas). */
export function customerPrice(p: RadarProduct): number {
  const groups = (p.product_addon_groups ?? []).map((g, i) => ({ id: String(i), name: '', min_select: Number(g.min_select) || 0, max_select: 0,
    addons: g.product_addons.filter((a) => a.is_active).map((a, j) => ({ id: String(j), name: '', price: Number(a.price) || 0 })) }))
  const price = Number(p.price) || 0
  return displayPrice({ id: p.id, category_id: null, name: p.name, description: p.description, price, final_price: price, image_path: p.image_path,
    is_featured: false, out_of_stock: false, addon_groups: groups }).value
}

/**
 * Situação de cada produto, com as mesmas regras do servidor (get_storefront):
 *  - indisponível: "esgotado hoje" ainda valendo; estoque controlado zerado (só com o recurso de estoque no plano);
 *    desativado ("fora da loja", decisão da loja: só informativo);
 *  - incompleto (só produtos ativos): preço que o cliente vê igual a zero; sem descrição; sem foto.
 * Nível: preço zero = alta (o cliente pode pedir de graça); esgotado/sem estoque = média; resto = baixa.
 */
export function productIssues(products: RadarProduct[], now: number, opt: { inventory: boolean }): ProductIssue[] {
  const out: ProductIssue[] = []
  for (const p of products) {
    const soldOut = !!p.sold_out_until && new Date(p.sold_out_until).getTime() > now
    const noStock = opt.inventory && p.track_stock && Number(p.stock_qty) <= 0
    const unavailable: Unavailable | null = !p.is_active ? 'inactive' : soldOut ? 'sold_out_today' : noStock ? 'out_of_stock' : null
    const missing: Missing[] = []
    if (p.is_active) {
      if (customerPrice(p) <= 0) missing.push('price')
      if (!p.description?.trim()) missing.push('description')
      if (!p.image_path?.trim()) missing.push('image')
    }
    if (!unavailable && !missing.length) continue
    const level: Level = missing.includes('price') ? 'critical'
      : unavailable === 'sold_out_today' || unavailable === 'out_of_stock' ? 'warning' : 'info'
    out.push({ id: p.id, name: p.name, level, unavailable, missing })
  }
  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.name.localeCompare(b.name, 'pt-BR'))
}

// ---- Resumo do dia ---------------------------------------------------------------------------------------

export interface DayOrder extends Pick<ShiftOrder, 'status' | 'total' | 'created_at'> {
  order_items?: { product_id: string | null; combo_id?: string | null; name: string; quantity: number }[]
}
export interface TopProduct { name: string; quantity: number; tied: string[] }
export interface DaySummary {
  /** todos os pedidos criados no dia (inclui cancelados) */
  received: number
  cancelled: number
  /** entregues/concluídos */
  completed: number
  /** em andamento agora (nem concluídos nem cancelados) */
  open: number
  /** soma dos pedidos não cancelados: a mesma regra de "Vendas" do Resumo do dia */
  revenue: number
  avgTicket: number
  top: TopProduct | null
}

/** Mínimo de pedidos válidos no dia para apontar o "mais vendido" (com menos, é sorte, não tendência). */
export const TOP_MIN_ORDERS = 3

export function daySummary(orders: DayOrder[]): DaySummary {
  const s = summarize(orders.map((o) => ({ number: 0, fulfillment: '', payment_method: '', payment_status: '', subtotal: 0, discount: 0,
    delivery_fee: 0, change_for: null, customer_name: '', ...o })))
  const valid = orders.filter((o) => o.status !== 'cancelled')
  return {
    received: orders.length, cancelled: orders.length - valid.length,
    completed: valid.filter((o) => o.status === 'delivered').length,
    open: valid.filter((o) => o.status !== 'delivered').length,
    revenue: s.sales, avgTicket: s.avgTicket,
    top: valid.length >= TOP_MIN_ORDERS ? topProduct(valid) : null,
  }
}

/** Item mais vendido em quantidade, nos pedidos não cancelados. Agrupa pelo produto (ou combo) e, para itens
 *  sem vínculo (produto excluído depois), pelo nome gravado no pedido. Empate: aparece o primeiro em ordem
 *  alfabética e os demais em `tied`. */
export function topProduct(orders: DayOrder[]): TopProduct | null {
  const acc = new Map<string, { name: string; quantity: number }>()
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    for (const i of o.order_items ?? []) {
      const key = i.product_id ? `p:${i.product_id}` : i.combo_id ? `c:${i.combo_id}` : `n:${i.name.trim().toLowerCase()}`
      const row = acc.get(key) ?? { name: i.name, quantity: 0 }
      row.quantity += Number(i.quantity) || 0
      acc.set(key, row)
    }
  }
  const rows = [...acc.values()].filter((r) => r.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'pt-BR'))
  if (!rows.length) return null
  const best = rows[0]
  return { name: best.name, quantity: best.quantity, tied: rows.slice(1).filter((r) => r.quantity === best.quantity).map((r) => r.name) }
}

// ---- Alertas -----------------------------------------------------------------------------------------------

export interface RadarAlert { key: string; level: Level; title: string; detail: string; count: number; target: 'orders' | 'products' }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Junta pedidos e produtos em alertas agrupados, do mais grave ao mais leve. Só entra o que a pessoa pode ver. */
export function buildAlerts(late: LateOrder[] | null, issues: ProductIssue[] | null): RadarAlert[] {
  const a: RadarAlert[] = []
  if (late) {
    const crit = late.filter((o) => o.level === 'critical')
    const warn = late.filter((o) => o.level === 'warning')
    if (crit.length) a.push({ key: 'orders-critical', level: 'critical', target: 'orders', count: crit.length,
      title: plural(crit.length, 'pedido muito atrasado', 'pedidos muito atrasados'),
      detail: 'Passaram bem do tempo previsto ou esperam confirmação há mais de 20 min.' })
    if (warn.length) a.push({ key: 'orders-late', level: 'warning', target: 'orders', count: warn.length,
      title: plural(warn.length, 'pedido atrasado', 'pedidos atrasados'), detail: 'Passaram do tempo configurado para a loja.' })
  }
  if (issues) {
    const by = (f: (i: ProductIssue) => boolean) => issues.filter(f).length
    const noPrice = by((i) => i.missing.includes('price'))
    const unavailableNow = by((i) => i.unavailable === 'sold_out_today' || i.unavailable === 'out_of_stock')
    const inactive = by((i) => i.unavailable === 'inactive')
    const noImage = by((i) => i.missing.includes('image'))
    const noDesc = by((i) => i.missing.includes('description'))
    if (noPrice) a.push({ key: 'products-price', level: 'critical', target: 'products', count: noPrice,
      title: plural(noPrice, 'produto sem preço', 'produtos sem preço'), detail: 'Estão visíveis na loja por R$ 0,00.' })
    if (unavailableNow) a.push({ key: 'products-unavailable', level: 'warning', target: 'products', count: unavailableNow,
      title: plural(unavailableNow, 'produto indisponível agora', 'produtos indisponíveis agora'), detail: 'Esgotados hoje ou com estoque zerado.' })
    if (noImage) a.push({ key: 'products-image', level: 'info', target: 'products', count: noImage,
      title: plural(noImage, 'produto sem foto', 'produtos sem foto'), detail: 'Produtos com foto chamam mais atenção na vitrine.' })
    if (noDesc) a.push({ key: 'products-description', level: 'info', target: 'products', count: noDesc,
      title: plural(noDesc, 'produto sem descrição', 'produtos sem descrição'), detail: 'Uma linha sobre o produto ajuda o cliente a escolher.' })
    if (inactive) a.push({ key: 'products-inactive', level: 'info', target: 'products', count: inactive,
      title: plural(inactive, 'produto desativado', 'produtos desativados'), detail: 'Fora da loja por decisão sua. Confira se ainda é o caso.' })
  }
  return a.sort((x, y) => LEVEL_RANK[x.level] - LEVEL_RANK[y.level])
}

export const UNAVAILABLE_LABEL: Record<Unavailable, string> = { sold_out_today: 'Esgotado hoje', out_of_stock: 'Sem estoque', inactive: 'Desativado' }
export const MISSING_LABEL: Record<Missing, string> = { price: 'sem preço', description: 'sem descrição', image: 'sem foto' }
