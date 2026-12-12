// Regras de exibição da loja pública (sem efeito no preço cobrado: o servidor recalcula tudo em quote_order/place_order).
import { describeHours, fmtTime, type OpeningHours } from './welcome'

export interface SfAddon { id: string; name: string; price: number }
export interface SfGroup { id: string; name: string; min_select: number; max_select: number; addons: SfAddon[] }
export interface SfProduct {
  id: string; category_id: string | null; name: string; description: string | null; price: number; final_price: number
  image_path: string | null; is_featured: boolean; out_of_stock: boolean; addon_groups: SfGroup[]
  /** esgotado hoje pela loja (volta sozinho à meia-noite); out_of_stock já vem verdadeiro junto */
  sold_out_today?: boolean
}

/** Preço mínimo para levar o produto: preço final + as opções obrigatórias mais baratas.
 *  `from` = true quando a escolha obrigatória pode deixar o preço maior ("A partir de"). */
export function displayPrice(p: SfProduct): { value: number; from: boolean } {
  let value = p.final_price
  let from = false
  for (const g of p.addon_groups) {
    if (g.min_select <= 0 || g.addons.length === 0) continue
    const prices = g.addons.map((a) => a.price).sort((a, b) => a - b)
    value += prices.slice(0, g.min_select).reduce((s, x) => s + x, 0)
    if (prices[prices.length - 1] > prices[0]) from = true
  }
  return { value: Math.round(value * 100) / 100, from }
}

export const hasPromo = (p: SfProduct) => p.final_price < p.price

/** Busca sem diferença de acentos e maiúsculas. */
export function normalize(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}
export function matches(p: SfProduct, term: string): boolean {
  const t = normalize(term)
  if (!t) return true
  return t.split(/\s+/).every((w) => normalize(p.name).includes(w) || normalize(p.description).includes(w))
}

/** Mais vendidos na ordem do servidor, só produtos visíveis (ativos e presentes no cardápio). */
export function bestSellers(ids: string[] | undefined, products: SfProduct[]): SfProduct[] {
  const byId = new Map(products.map((p) => [p.id, p]))
  return (ids ?? []).map((id) => byId.get(id)).filter((p): p is SfProduct => Boolean(p))
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/** Horário de hoje no fuso da loja ("Hoje: 18h às 23h" | "Hoje: fechado" | null sem horários cadastrados). */
export function todayHours(hours: OpeningHours | null, now = new Date(), timeZone = 'America/Sao_Paulo'): string | null {
  const { open } = describeHours(hours)
  if (open.length === 0) return null
  const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(now).toLowerCase().slice(0, 3)
  const key = DAY_KEYS.find((k) => k === wd) ?? 'mon'
  const ranges = (hours?.[key] ?? []).filter((r) => fmtTime(r[0]) && fmtTime(r[1]))
  if (ranges.length === 0) return 'Hoje: fechado'
  return `Hoje: ${ranges.map(([a, b]) => `${fmtTime(a)} às ${fmtTime(b)}`).join(' e ')}`
}

/** Cor de texto legível sobre a cor da marca (WCAG: ≥ 3:1 para texto grande/negrito). */
export function onColor(hex: string): '#ffffff' | '#1c1917' {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '')
  if (!m) return '#ffffff'
  const n = parseInt(m[1], 16)
  const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  // texto branco enquanto o contraste for ≥ 3:1 (AA para texto grande/negrito, usado em faixas e botões)
  return 1.05 / (L + 0.05) >= 3 ? '#ffffff' : '#1c1917'
}

/** "30–45 min" a partir do tempo estimado. */
export function etaLabel(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null
  if (minutes < 20) return `${minutes} min`
  const lo = Math.max(5, Math.round((minutes - 10) / 5) * 5)
  const hi = Math.round((minutes + 5) / 5) * 5
  return `${lo}–${hi} min`
}

/** Texto do preço de uma opção: num grupo obrigatório de produto com preço base zero (ex.: tamanhos), o valor da
 *  opção é o próprio preço ("R$ 35,00"); nos demais casos é um acréscimo ("+ R$ 5,00"). Opção grátis: sem texto. */
export function optionPrice(product: Pick<SfProduct, 'final_price'>, group: Pick<SfGroup, 'min_select'>, price: number, fmt: (v: number) => string): string {
  if (price <= 0) return ''
  return group.min_select > 0 && product.final_price === 0 ? fmt(price) : `+ ${fmt(price)}`
}

/** Escolha de opções de um grupo (mesma regra na vitrine e no Garçom Mesa): grupo de 1 troca a escolha;
 *  nos demais, marca/desmarca até o máximo. O servidor revalida mínimo e máximo ao calcular o pedido. */
export function toggleChoice(chosen: Record<string, string[]>, g: Pick<SfGroup, 'id' | 'max_select'>, id: string): Record<string, string[]> {
  const cur = chosen[g.id] ?? []
  if (cur.includes(id)) return { ...chosen, [g.id]: cur.filter((x) => x !== id) }
  if (g.max_select === 1) return { ...chosen, [g.id]: [id] }
  if (cur.length >= g.max_select) return chosen
  return { ...chosen, [g.id]: [...cur, id] }
}

/** Primeiro grupo obrigatório ainda sem a quantidade mínima escolhida (ou undefined). */
export const missingGroup = (groups: SfGroup[], chosen: Record<string, string[]>) =>
  groups.find((g) => (chosen[g.id]?.length ?? 0) < g.min_select)
