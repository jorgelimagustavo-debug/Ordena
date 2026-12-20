// Transferências e correções das comandas (ORDENA Comandas, fase 3): regras puras das telas de
// trocar a comanda de lugar, mover itens e corrigir/remover itens. O servidor (0045) é quem valida e
// grava tudo (comanda aberta, rodada não paga, quantidade já paga, saldo, permissão e motivo).
import type { BoardTable } from './tables'
import type { Bill, BillItem } from './tableBill'

/** Destino de uma transferência: comanda aberta, mesa livre ou número de comanda (novo ou livre). */
export type MoveTarget =
  | { kind: 'session'; id: string; label: string }
  | { kind: 'table'; id: string; label: string }
  | { kind: 'tab'; number: number; label: string }

/** Comandas abertas (menos a atual) e mesas livres ativas, para escolher o destino. */
export function moveTargets(tables: BoardTable[], currentTableId: string | null | undefined): { open: BoardTable[]; free: BoardTable[] } {
  const active = tables.filter((t) => t.is_active !== false && t.id !== currentTableId)
  return {
    open: active.filter((t) => !!t.session),
    free: active.filter((t) => !t.session && t.kind !== 'tab'),
  }
}

/** Valor do <select> de destino ↔ destino. */
export function targetValue(t: MoveTarget): string {
  return t.kind === 'tab' ? 'tab' : `${t.kind}:${t.id}`
}

export function tabLabel(n: number): string {
  return `Comanda ${String(n).padStart(2, '0')}`
}

/** Número de comanda digitado (1 a 9999) ou null. */
export function parseTabNumber(s: string): number | null {
  const v = s.trim()
  if (!/^\d{1,4}$/.test(v)) return null
  const n = Number(v)
  return n >= 1 && n <= 9999 ? n : null
}

/** Motivo opcional (transferências): vazio ou de 3 a 200 letras. */
export function optionalReasonIssue(s: string): string | null {
  const v = s.trim()
  if (!v) return null
  return v.length < 3 ? 'O motivo precisa ter pelo menos 3 letras.' : v.length > 200 ? 'Motivo muito longo.' : null
}

/** Itens que podem mudar de comanda: rodada não paga e quantidade ainda não paga por itens. */
export function movableItems(bill: Pick<Bill, 'items'>): (BillItem & { left: number })[] {
  return bill.items.filter((i) => !i.round_paid).map((i) => ({ ...i, left: i.quantity - i.paid_quantity })).filter((i) => i.left > 0)
}

/** Itens que podem ser corrigidos (diminuir ou remover): rodada não paga e algo ainda não pago. */
export function correctableItems(bill: Pick<Bill, 'items'>): (BillItem & { min: number; alone: boolean })[] {
  return bill.items.filter((i) => !i.round_paid && i.paid_quantity < i.quantity).map((i) => ({
    ...i, min: i.paid_quantity, alone: bill.items.filter((x) => x.round === i.round).length === 1,
  }))
}

/** Quantos itens e quanto valem os escolhidos para mover. */
export function pickedSummary(items: Pick<BillItem, 'id' | 'quantity' | 'total'>[], picked: Record<string, number>): { units: number; value: number } {
  return items.reduce((a, i) => {
    const q = picked[i.id] ?? 0
    return q > 0 ? { units: a.units + q, value: a.value + Math.round((i.total * q * 100) / i.quantity) / 100 } : a
  }, { units: 0, value: 0 })
}

/** Lista para a API: [{ id, quantity }]. */
export function pickedPayload(picked: Record<string, number>): { id: string; quantity: number }[] {
  return Object.entries(picked).filter(([, q]) => q > 0).map(([id, quantity]) => ({ id, quantity }))
}

/** Pagamento já feito que a mudança deixaria maior que a conta (prévia; o servidor confere). */
export function overpaidAfter(bill: Pick<Bill, 'subtotal' | 'discount' | 'service_pct' | 'paid'>, removed: number): boolean {
  const sub = Math.max(bill.subtotal - removed, 0)
  const disc = Math.min(bill.discount, sub)
  const total = sub - disc + Math.round((sub - disc) * bill.service_pct) / 100
  return Math.round(total * 100) < Math.round(bill.paid * 100)
}

type EventData = Record<string, unknown>
const itemsText = (d: EventData) => {
  const items = Array.isArray(d.items) ? (d.items as { name?: string; quantity?: number }[]) : []
  return items.map((i) => `${i.quantity ?? 1}x ${i.name ?? 'item'}`).join(', ')
}
const why = (d: EventData) => (d.reason ? ` · ${String(d.reason)}` : '')

/** Textos da linha do tempo para os eventos da fase 3. */
export function transferEventText(kind: string, d: EventData, fmt: (v: number) => string): string | null {
  switch (kind) {
    case 'items_moved_out': return `Itens enviados para ${d.to ?? '?'}: ${itemsText(d)}${why(d)}`
    case 'items_moved_in': return `Itens recebidos de ${d.from ?? '?'}: ${itemsText(d)}${why(d)}`
    case 'item_corrected': return `${d.name ?? 'Item'} corrigido de ${d.from} para ${d.to} (rodada #${d.number ?? '?'})${d.amount != null ? ` · −${fmt(Number(d.amount))}` : ''}${why(d)}`
    case 'item_removed': return `${d.name ?? 'Item'} removido (rodada #${d.number ?? '?'})${d.amount != null ? ` · −${fmt(Number(d.amount))}` : ''}${why(d)}`
    case 'round_cancelled': return `Rodada #${d.number ?? '?'} cancelada (${d.quantity ?? ''}x ${d.name ?? 'item'})${d.amount != null ? ` · −${fmt(Number(d.amount))}` : ''}${why(d)}`
    default: return null
  }
}
