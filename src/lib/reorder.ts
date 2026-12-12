// "Pedir de novo": itens de um pedido guardados SÓ no navegador do cliente (junto do atalho em "Pedidos neste
// aparelho") e remontados contra o cardápio ATUAL da loja. Nada aqui define preço cobrado: o servidor recalcula
// tudo em quote_order/place_order. O armazenamento local pode ter sido editado ou corrompido, então toda leitura
// passa por sanitizeLines (o que não estiver íntegro é descartado).
import type { SfProduct } from './storefront'

export interface ReorderLine {
  product_id?: string
  combo_id?: string
  /** Nome no momento do pedido (para avisar o que saiu do cardápio). */
  name: string
  /** Preço unitário (com opções) no momento do pedido, só para avisar mudança de preço. */
  unit: number
  quantity: number
  addon_ids: string[]
  addon_names: string[]
  notes: string
}

/** Mesmo formato da linha do carrinho da vitrine. */
export interface CartItem extends ReorderLine { key: string }

export const REORDER_MAX_LINES = 50
const MAX_ADDONS = 30
const MAX_NOTES = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
const round2 = (n: number) => Math.round(n * 100) / 100

function sanitizeLine(v: unknown): ReorderLine | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const hasP = o.product_id !== undefined, hasC = o.combo_id !== undefined
  if (hasP === hasC) return null // exatamente um: produto OU combo
  if (hasP && !isUuid(o.product_id)) return null
  if (hasC && !isUuid(o.combo_id)) return null
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 120) return null
  if (typeof o.unit !== 'number' || !Number.isFinite(o.unit) || o.unit < 0 || o.unit > 100000) return null
  if (!Number.isInteger(o.quantity) || (o.quantity as number) < 1 || (o.quantity as number) > 99) return null
  if (!Array.isArray(o.addon_ids) || o.addon_ids.length > MAX_ADDONS || !o.addon_ids.every(isUuid)) return null
  if (new Set(o.addon_ids).size !== o.addon_ids.length) return null
  if (hasC && o.addon_ids.length) return null // combo não tem opções
  const names = Array.isArray(o.addon_names) && o.addon_names.length === o.addon_ids.length
    && o.addon_names.every((n) => typeof n === 'string' && n.length <= 120) ? (o.addon_names as string[]) : o.addon_ids.map(() => '')
  if (o.notes !== undefined && typeof o.notes !== 'string') return null
  const notes = ((o.notes as string | undefined) ?? '').trim()
  if (notes.length > MAX_NOTES) return null
  return {
    ...(hasP ? { product_id: o.product_id as string } : { combo_id: o.combo_id as string }),
    name: o.name.trim(), unit: round2(o.unit), quantity: o.quantity as number,
    addon_ids: [...(o.addon_ids as string[])], addon_names: [...names], notes,
  }
}

/** Itens íntegros (descarta os inválidos). `undefined` quando não sobra nenhum. */
export function sanitizeLines(v: unknown): ReorderLine[] | undefined {
  if (!Array.isArray(v)) return undefined
  const lines = v.slice(0, REORDER_MAX_LINES).map(sanitizeLine).filter((l): l is ReorderLine => l !== null)
  return lines.length ? lines : undefined
}

/** Itens do carrinho no momento do envio, no formato guardado no aparelho. */
export function linesFromCart(cart: readonly Omit<CartItem, 'key'>[]): ReorderLine[] | undefined {
  return sanitizeLines(cart.map((l) => ({
    ...(l.product_id ? { product_id: l.product_id } : { combo_id: l.combo_id }),
    name: l.name, unit: l.unit, quantity: l.quantity, addon_ids: l.addon_ids, addon_names: l.addon_names, notes: l.notes,
  })))
}

export type ReorderChange =
  | { kind: 'gone'; name: string }                       // saiu do cardápio
  | { kind: 'sold_out'; name: string; today?: boolean }  // esgotado agora (today: marcado pela loja como esgotado hoje)
  | { kind: 'options'; name: string }                    // as opções mudaram: precisa escolher de novo
  | { kind: 'addon_gone'; name: string; addon: string }  // uma opção saiu, o item segue sem ela
  | { kind: 'price'; name: string; from: number; to: number }

export interface ReorderMenu {
  products: SfProduct[]
  combos: { id: string; name: string; price: number; sold_out_today?: boolean }[]
  combosEnabled: boolean
}

/** Remonta os itens com o cardápio atual: só o que existe, com o preço de agora, e a lista do que mudou. */
export function rebuildLines(saved: readonly ReorderLine[], menu: ReorderMenu): { lines: ReorderLine[]; changes: ReorderChange[] } {
  const lines: ReorderLine[] = []
  const changes: ReorderChange[] = []
  const products = new Map(menu.products.map((p) => [p.id, p]))
  const combos = new Map(menu.combos.map((c) => [c.id, c]))

  for (const s of saved) {
    if (s.combo_id) {
      const c = menu.combosEnabled ? combos.get(s.combo_id) : undefined
      if (!c) { changes.push({ kind: 'gone', name: s.name }); continue }
      if (c.sold_out_today) { changes.push({ kind: 'sold_out', name: c.name, today: true }); continue }
      const unit = round2(c.price)
      if (unit !== s.unit) changes.push({ kind: 'price', name: c.name, from: s.unit, to: unit })
      lines.push({ combo_id: c.id, name: c.name, unit, quantity: s.quantity, addon_ids: [], addon_names: [], notes: s.notes })
      continue
    }
    const p = products.get(s.product_id!)
    if (!p) { changes.push({ kind: 'gone', name: s.name }); continue }
    if (p.out_of_stock) { changes.push(p.sold_out_today ? { kind: 'sold_out', name: p.name, today: true } : { kind: 'sold_out', name: p.name }); continue }

    const where = new Map(p.addon_groups.flatMap((g) => g.addons.map((a) => [a.id, { a, g }] as const)))
    const kept = s.addon_ids.filter((id) => where.has(id))
    const lost = s.addon_ids.map((id, i) => ({ id, name: s.addon_names[i] })).filter((x) => !where.has(x.id))
    // as escolhas que sobraram precisam continuar válidas nos grupos de hoje (mínimo e máximo)
    const valid = p.addon_groups.every((g) => {
      const n = kept.filter((id) => where.get(id)!.g.id === g.id).length
      return n >= g.min_select && n <= g.max_select
    })
    if (!valid) { changes.push({ kind: 'options', name: p.name }); continue }
    for (const x of lost) changes.push({ kind: 'addon_gone', name: p.name, addon: x.name || 'uma opção' })

    const addons = kept.map((id) => where.get(id)!.a)
    const unit = round2(p.final_price + addons.reduce((sum, a) => sum + a.price, 0))
    if (unit !== s.unit) changes.push({ kind: 'price', name: p.name, from: s.unit, to: unit })
    lines.push({ product_id: p.id, name: p.name, unit, quantity: s.quantity, addon_ids: kept, addon_names: addons.map((a) => a.name), notes: s.notes })
  }
  return { lines, changes }
}

/** Chave da linha no carrinho (mesma regra do botão "Adicionar" da vitrine). */
export function cartKeyOf(l: Pick<ReorderLine, 'product_id' | 'combo_id' | 'addon_ids' | 'notes'>): string {
  return [l.product_id ?? l.combo_id, ...l.addon_ids.slice().sort(), l.notes].join('|')
}

/** Soma as linhas ao carrinho atual (mesma linha = soma a quantidade, até 99). Não apaga nada do carrinho. */
export function mergeIntoCart(cart: readonly CartItem[], add: readonly ReorderLine[]): CartItem[] {
  const out = cart.map((c) => ({ ...c }))
  for (const l of add) {
    const key = cartKeyOf(l)
    const found = out.find((x) => x.key === key)
    if (found) found.quantity = Math.min(99, found.quantity + l.quantity)
    else out.push({ ...l, key })
  }
  return out
}
