// Regras puras da fila de pedidos do painel (leitura rápida dos cartões e próxima ação).
// Sem acesso a banco: as transições continuam validadas pelo servidor (update_order_status).
import { changeDue } from './ticket'

export interface QueueOrder { status: string; fulfillment: string; created_at: string; payment_method: string; payment_status: string
  total: number | string; change_for: number | string | null; notes: string | null
  order_items: { name: string; quantity: number; notes: string | null }[] }

/** perms: basta uma delas (espelha update_order_status). */
export interface NextAction { to: string; label: string; short: string; perms: string[] }

const KITCHEN = ['orders.edit', 'kitchen.update']
const EDIT = ['orders.edit']
const NEXT: Record<string, NextAction[]> = {
  pending: [{ to: 'confirmed', label: 'Confirmar pedido', short: 'Confirmar', perms: ['orders.confirm'] }],
  confirmed: [{ to: 'preparing', label: 'Iniciar preparo', short: 'Iniciar preparo', perms: KITCHEN },
    { to: 'ready', label: 'Marcar pronto', short: 'Pronto', perms: KITCHEN }],
  preparing: [{ to: 'ready', label: 'Marcar pronto', short: 'Marcar pronto', perms: KITCHEN }],
  ready: [{ to: 'out_for_delivery', label: 'Saiu para entrega', short: 'Saiu p/ entrega', perms: EDIT },
    { to: 'delivered', label: 'Concluir', short: 'Concluir', perms: EDIT }],
  out_for_delivery: [{ to: 'delivered', label: 'Entregue', short: 'Entregue', perms: EDIT }],
}

/** Próximas etapas válidas (as mesmas que o servidor aceita): entrega passa por "saiu para entrega"; retirada/mesa concluem direto. */
export function nextActions(o: Pick<QueueOrder, 'status' | 'fulfillment'>, can: (perm: string) => boolean = () => true): NextAction[] {
  return (NEXT[o.status] ?? [])
    .filter((n) => n.perms.some(can))
    .filter((n) => n.to !== 'out_for_delivery' || o.fulfillment === 'delivery')
    .filter((n) => !(n.to === 'delivered' && o.status === 'ready' && o.fulfillment === 'delivery'))
}

/** A ação principal do cartão (a mais comum): a primeira etapa válida. */
export const primaryAction = (o: Pick<QueueOrder, 'status' | 'fulfillment'>, can?: (perm: string) => boolean): NextAction | null =>
  nextActions(o, can)[0] ?? null

export type Urgency = 'normal' | 'attention' | 'late'
/** Limites em minutos desde a criação: pendente pede resposta rápida; os demais seguem o tempo típico de preparo/entrega. */
export const URGENCY = { pending: [5, 10], open: [40, 60] } as const

export function orderAge(createdAt: string, now: number, status: string): { minutes: number; label: string; urgency: Urgency } {
  const minutes = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60000))
  const label = minutes < 1 ? 'agora' : minutes < 60 ? `há ${minutes} min`
    : minutes < 24 * 60 ? `há ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, '0')}` : ''}`
    : `há ${Math.floor(minutes / 1440)} d`
  const finished = status === 'delivered' || status === 'cancelled'
  const [warn, late] = status === 'pending' ? URGENCY.pending : URGENCY.open
  const urgency: Urgency = finished ? 'normal' : minutes >= late ? 'late' : minutes >= warn ? 'attention' : 'normal'
  return { minutes, label, urgency }
}

/** "2x Pizza, 1x Coca +2" — resumo curto dos itens para o cartão. */
export function itemsSummary(items: QueueOrder['order_items'], max = 2): { text: string; count: number } {
  const count = items.reduce((s, i) => s + Number(i.quantity || 0), 0)
  const shown = items.slice(0, max).map((i) => `${i.quantity}x ${i.name}`).join(', ')
  const rest = items.length - max
  return { text: rest > 0 ? `${shown} +${rest}` : shown, count }
}

/** Há observação do pedido ou de algum item (para sinalizar no cartão). */
export const hasNotes = (o: Pick<QueueOrder, 'notes' | 'order_items'>) =>
  !!o.notes?.trim() || o.order_items.some((i) => !!i.notes?.trim())

/** Troco a levar (só dinheiro, com valor acima do total). */
export const changeToBring = (o: Pick<QueueOrder, 'payment_method' | 'total' | 'change_for'>) => changeDue(o.payment_method, o.total, o.change_for)

/** Endereço em uma linha: "Rua X, 10 - Casa 2 - Centro". */
export function addressLine(a: Record<string, string> | null | undefined): string {
  if (!a) return ''
  const street = [a.street, a.number].filter(Boolean).join(', ')
  return [street, a.complement, a.neighborhood].filter((x) => x && String(x).trim()).join(' - ')
}

/** Título da aba com a contagem de pedidos aguardando confirmação. */
export const queueTitle = (pending: number) => (pending > 0 ? `(${pending}) Pedidos · ORDENA` : 'Pedidos · ORDENA')
