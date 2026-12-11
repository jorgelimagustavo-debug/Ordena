// Descoberta de lojas (Fase H): tipos e regras de exibição da home pública.
// Só campos públicos de vitrine, vindos do servidor. Não há (e não se inventa) nota, avaliações, distância,
// notificações nem perfil de consumidor: esses dados não existem no ORDENA.
import { SEGMENTS, type Segment } from './welcome'
import { etaLabel, normalize } from './storefront'

export interface PublicStore {
  slug: string
  name: string
  segment: Segment | null
  description: string | null
  logo_path: string | null
  cover_path: string | null
  neighborhood: string | null
  city: string | null
  state: string | null
  /** Calculado no servidor (horário de funcionamento + "aberto/fechado agora" do lojista). */
  is_open: boolean
  estimated_minutes: number | null
  accepts_delivery: boolean
  accepts_pickup: boolean
}

export const SEGMENT_ORDER: Segment[] = SEGMENTS.map((s) => s.value)

/** Nome da categoria no plural, como aparece na descoberta ("Pizzarias"). */
const PLURAL: Record<Segment, string> = {
  pizzaria: 'Pizzarias', hamburgueria: 'Hamburguerias', restaurante: 'Restaurantes',
  sorveteria: 'Sorveterias', cafeteria: 'Cafeterias', outro: 'Outros',
}
export const segmentLabel = (s: Segment | null | undefined, plural = false): string =>
  plural ? PLURAL[s ?? 'outro'] : (SEGMENTS.find((x) => x.value === s)?.label ?? 'Outro')

/** Categorias com pelo menos uma loja, na ordem oficial, com a contagem real. */
export function categoriesOf(stores: PublicStore[]): { segment: Segment; label: string; count: number }[] {
  const n = new Map<Segment, number>()
  for (const s of stores) { const k = s.segment ?? 'outro'; n.set(k, (n.get(k) ?? 0) + 1) }
  return SEGMENT_ORDER.filter((k) => n.has(k)).map((k) => ({ segment: k, label: segmentLabel(k, true), count: n.get(k)! }))
}

/** "Bairro · Cidade – UF", só com o que a loja cadastrou. */
export function placeLabel(s: Pick<PublicStore, 'neighborhood' | 'city' | 'state'>): string | null {
  const city = [s.city, s.state].filter(Boolean).join(' – ')
  return [s.neighborhood, city].filter(Boolean).join(' · ') || null
}

/** "Cidade – UF" da loja, ou "" quando não cadastrou cidade. */
export const cityOf = (s: Pick<PublicStore, 'city' | 'state'>): string => (s.city ? [s.city, s.state].filter(Boolean).join(' – ') : '')

/** Cidades reais das lojas ("Cidade – UF"), em ordem alfabética, para o filtro de região. */
export function citiesOf(stores: PublicStore[]): string[] {
  const set = new Set(stores.map(cityOf).filter(Boolean))
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

/** Busca por nome, tipo, bairro ou cidade, sem diferença de acentos. */
export function matchesStore(s: PublicStore, term: string): boolean {
  const t = normalize(term)
  if (!t) return true
  const hay = normalize([s.name, segmentLabel(s.segment), segmentLabel(s.segment, true), s.neighborhood, s.city, s.description].join(' '))
  return t.split(/\s+/).every((w) => hay.includes(w))
}

/** Lojas abertas primeiro; depois por nome. Sem "relevância" inventada. */
export function sortStores(stores: PublicStore[]): PublicStore[] {
  return [...stores].sort((a, b) => Number(b.is_open) - Number(a.is_open) || a.name.localeCompare(b.name, 'pt-BR'))
}

/** Detalhes curtos e verdadeiros do cartão: tempo estimado e modos de atendimento. */
export function storeFacts(s: PublicStore): string[] {
  const out: string[] = []
  const eta = etaLabel(s.estimated_minutes)
  if (eta && s.accepts_delivery) out.push(eta)
  if (s.accepts_delivery && s.accepts_pickup) out.push('Entrega e retirada')
  else if (s.accepts_delivery) out.push('Entrega')
  else if (s.accepts_pickup) out.push('Retirada no local')
  return out
}

/** Filtros da página de lojas. Todos opcionais; combinados com "e". */
export interface StoreFilter {
  segment?: Segment | null
  city?: string | null
  term?: string
  openNow?: boolean
  delivery?: boolean
  pickup?: boolean
}

/** Aplica os filtros e devolve as lojas abertas primeiro (mesma ordem de sortStores). */
export function filterStores(stores: PublicStore[], f: StoreFilter): PublicStore[] {
  return sortStores(stores.filter((s) =>
    (!f.segment || (s.segment ?? 'outro') === f.segment)
    && (!f.city || cityOf(s) === f.city)
    && (!f.openNow || s.is_open)
    && (!f.delivery || s.accepts_delivery)
    && (!f.pickup || s.accepts_pickup)
    && matchesStore(s, f.term ?? '')))
}

/** Segmento vindo da URL (?categoria=), só se for um dos oficiais. */
export const parseSegment = (v: string | null): Segment | null => (v && (SEGMENT_ORDER as string[]).includes(v) ? (v as Segment) : null)
