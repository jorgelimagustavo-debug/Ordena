// Regras de exibição da revisão de importação (o servidor continua decidindo em menu_import_summary/apply_menu_import).

export interface ReviewSummary { create: number; update: number; missing_price: number; unconfirmed_duplicates: number; invalid_updates: number
  fits_products: boolean; fits_categories: boolean; ready: boolean }

const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`

/** O que falta para o botão "Importar" liberar, em frases curtas (vazio quando está pronto). */
export function reviewBlockers(s: ReviewSummary): string[] {
  if (s.ready) return []
  const out: string[] = []
  if (s.missing_price > 0) out.push(`preencha o preço de ${n(s.missing_price, 'item', 'itens')} ou marque "Ignorar"`)
  if (s.unconfirmed_duplicates > 0) out.push('confira os itens duplicados')
  if (s.invalid_updates > 0) out.push(`escolha outra opção para ${n(s.invalid_updates, 'item', 'itens')} marcado(s) para atualizar um produto que não existe mais`)
  if (!s.fits_products) out.push('ignore alguns itens para caber no limite de produtos do plano')
  if (!s.fits_categories) out.push('o limite de categorias do plano foi atingido')
  if (s.create + s.update === 0) out.push('marque ao menos um item para criar ou atualizar')
  return out
}

/** Preço no formato do campo de revisão: "34,90" (vazio quando não há preço). */
export const priceField = (price: number | null): string => (price == null ? '' : price.toFixed(2).replace('.', ','))
