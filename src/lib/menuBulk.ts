// Regras puras do gerenciamento do cardápio (etapa 6): reordenação, ajuste de preço e validação de adicionais.
// O servidor (bulk_update_products / reorder_*) é quem decide e grava; aqui só a montagem da tela.

/** Troca o item de posição com o vizinho. Fora dos limites devolve null (nada a fazer). */
export function moveItem<T>(list: readonly T[], index: number, dir: -1 | 1): T[] | null {
  const to = index + dir
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return null
  const next = list.slice()
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

export type PriceKind = 'up_percent' | 'down_percent' | 'plus' | 'minus' | 'set'
export const PRICE_KINDS: { key: PriceKind; label: string; unit: '%' | 'R$' }[] = [
  { key: 'up_percent', label: 'Aumentar em %', unit: '%' },
  { key: 'down_percent', label: 'Diminuir em %', unit: '%' },
  { key: 'plus', label: 'Somar valor (R$)', unit: 'R$' },
  { key: 'minus', label: 'Subtrair valor (R$)', unit: 'R$' },
  { key: 'set', label: 'Definir o mesmo preço (R$)', unit: 'R$' },
]

export interface PriceParams { mode: 'percent' | 'amount' | 'set'; value: number }

/** Converte a escolha da tela no formato do servidor. Devolve uma mensagem quando o valor é inválido. */
export function priceParams(kind: PriceKind, raw: string): PriceParams | string {
  const v = Number(String(raw).replace(',', '.'))
  if (!String(raw).trim() || !Number.isFinite(v)) return 'Informe um valor.'
  if (kind === 'set') return v < 0 || v > 100000 ? 'Informe um preço entre R$ 0,00 e R$ 100.000,00.' : { mode: 'set', value: round2(v) }
  if (v <= 0) return 'Informe um valor maior que zero.'
  if (kind === 'up_percent') return v > 300 ? 'O aumento pode ser de no máximo 300%.' : { mode: 'percent', value: v }
  if (kind === 'down_percent') return v > 90 ? 'A redução pode ser de no máximo 90%.' : { mode: 'percent', value: -v }
  if (v > 100000) return 'Valor muito alto.'
  return { mode: 'amount', value: kind === 'plus' ? round2(v) : -round2(v) }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

interface AddonLike { name: string }
interface GroupLike { name: string; min_select: number; max_select: number; product_addons: AddonLike[] }

/** Um grupo obrigatório sem opções suficientes deixaria o produto impossível de pedir na loja. */
export function groupProblem(groups: GroupLike[]): string | null {
  for (const g of groups) {
    if (!g.name.trim()) continue
    const options = g.product_addons.filter((a) => a.name.trim()).length
    if (g.min_select < 0 || g.max_select < 0) return `Grupo "${g.name}": mínimo e máximo não podem ser negativos.`
    if (options === 0) return `Grupo "${g.name}": adicione pelo menos uma opção ou remova o grupo.`
    if (g.min_select > options) return `Grupo "${g.name}": o mínimo (${g.min_select}) é maior que o número de opções (${options}).`
  }
  return null
}

/** Grupo pronto de tamanhos: escolha obrigatória de 1. O preço de cada opção soma ao preço do produto. */
export const SIZE_PRESET = { name: 'Tamanho', min_select: 1, max_select: 1, options: ['Pequeno', 'Médio', 'Grande'] }
