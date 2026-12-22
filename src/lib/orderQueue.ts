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

/** Título da aba: pedidos novos ainda não abertos têm prioridade; senão, a contagem de pedidos aguardando confirmação. */
export const queueTitle = (pending: number, unseen = 0) => (unseen > 0
  ? `(${unseen}) ${unseen === 1 ? 'Novo pedido' : 'Novos pedidos'} · ORDENA`
  : pending > 0 ? `(${pending}) Pedidos · ORDENA` : 'Pedidos · ORDENA')

/** Tempo estimado configurado pela loja para este pedido (minutos): a região de entrega tem prioridade;
 *  senão vale o tempo geral da loja. Sem valor configurado (vazio ou 0) não há estimativa: nada é inventado. */
export function estimateFor(o: { fulfillment: string; zone_id?: string | null }, storeMinutes: number | null | undefined,
  zoneMinutes: Record<string, number | null | undefined> = {}): number | null {
  const valid = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null)
  const zone = o.fulfillment === 'delivery' && o.zone_id ? valid(zoneMinutes[o.zone_id]) : null
  return zone ?? valid(storeMinutes)
}

export interface OrderTiming { minutes: number; label: string; urgency: Urgency; estimate: number | null; dueAt: number | null; lateBy: number | null }

/** Tempo do pedido medido contra o tempo estimado: atrasado quando passou de horário do pedido + estimativa.
 *  Pendentes mantêm o aviso de confirmação rápida (5/10 min). Sem estimativa, valem as regras anteriores. */
export function orderTiming(createdAt: string, now: number, status: string, estimate: number | null): OrderTiming {
  const base = orderAge(createdAt, now, status)
  const finished = status === 'delivered' || status === 'cancelled'
  if (!estimate || finished) return { ...base, estimate: finished ? null : estimate, dueAt: null, lateBy: null }
  const dueAt = new Date(createdAt).getTime() + estimate * 60000
  const lateBy = now > dueAt ? Math.max(1, Math.floor((now - dueAt) / 60000)) : null
  const urgency: Urgency = lateBy ? 'late'
    : status === 'pending' ? base.urgency
    : base.minutes >= Math.ceil(estimate * 0.8) ? 'attention' : 'normal'
  return { ...base, urgency, estimate, dueAt, lateBy }
}

/** Ordem da fila dentro de cada etapa: atrasados primeiro (o mais atrasado no topo); os demais mantêm a ordem de chegada. */
export function sortQueue<T extends { created_at: string }>(items: T[], lateBy: (o: T) => number | null): T[] {
  return items.map((o, i) => ({ o, i, l: lateBy(o) ?? -1 }))
    .sort((a, b) => b.l - a.l || a.i - b.i).map((x) => x.o)
}

/** Pedidos pendentes ainda não abertos neste aparelho (lançados no balcão não contam: quem lançou já viu). */
export const unseenPending = (orders: { id: string; status: string; source?: string }[], seen: ReadonlySet<string>) =>
  orders.filter((o) => o.status === 'pending' && o.source !== 'manual' && !seen.has(o.id)).map((o) => o.id)

// ── Janela da fila (pente-fino B2) ────────────────────────────────────────────────────────────────
/** Quantos pedidos em andamento a fila carrega de uma vez. */
export const QUEUE_LIMIT = 200

/** A fila busca sempre os MAIS RECENTES (do mais novo para o mais antigo, com limite) e mostra do mais antigo para
 *  o mais novo. Assim um pedido novo nunca fica de fora porque há pedidos antigos sem finalizar. */
export const queueOldestFirst = <T extends { created_at: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))

export interface QueueNotice {
  /** pedidos em andamento de dias anteriores (no fuso da loja) */
  older: number
  /** pedidos em andamento que não cabem na janela atual */
  hidden: number
  /** texto do aviso de pedidos antigos, ou null */
  olderText: string | null
  /** texto do aviso de janela cheia, ou null */
  hiddenText: string | null
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** Avisos da fila. `total` = pedidos em andamento; `shown` = quantos vieram na janela; `older` = quantos são de dias
 *  anteriores; `oldView` = a tela está mostrando só os antigos. Contagens nulas (ainda carregando ou erro) não avisam. */
export function queueNotice(p: { total: number | null; shown: number; older: number | null; oldView?: boolean; limit?: number }): QueueNotice {
  const limit = p.limit ?? QUEUE_LIMIT
  const older = Math.max(0, p.older ?? 0)
  const pool = p.oldView ? older : Math.max(0, p.total ?? 0)
  const hidden = p.total === null && !p.oldView ? 0 : Math.max(0, pool - Math.min(p.shown, limit))
  return {
    older,
    hidden,
    olderText: older > 0
      ? `${plural(older, 'pedido continua', 'pedidos continuam')} em andamento desde dias anteriores. Finalize ou cancele para manter a fila em dia.`
      : null,
    hiddenText: hidden > 0
      ? p.oldView
        ? `Mostrando os ${Math.min(p.shown, limit)} pedidos antigos mais antigos. Finalize estes para ver os demais (${hidden}).`
        : `Mostrando os ${Math.min(p.shown, limit)} pedidos mais recentes. ${plural(hidden, 'pedido mais antigo ficou', 'pedidos mais antigos ficaram')} de fora desta lista.`
      : null,
  }
}
