// Ticket de cozinha das comandas (fase 4): só as rodadas novas de cada envio, bobina 80 mm ou 58 mm.
// Módulo puro: monta o HTML a partir do que kitchen_print_rounds devolveu; nada aqui acessa rede, banco ou DOM.
// O que vai para o papel: mesa/comanda em destaque, número da rodada, responsável, quem lançou e os itens.
// Nunca telefone, sobrenome ou preço. Todo texto digitado (itens, observações, nomes) é escapado.
import { addonLines, BASE_CSS, escapeHtml, paperCss, type Paper } from './ticket'

export interface KitchenItem { name: string; quantity: number; notes: string | null; addons: { id?: string | null; name: string }[] | null }
export interface KitchenRound { order_id: string; number: number; status: string; created_at: string; round: number
  notes: string | null; launched_by: string | null; reprint: boolean; items: KitchenItem[] }
export interface KitchenPrint { session_id: string; table?: { label: string; kind: 'table' | 'tab'; tab_number: number | null; name: string | null } | null
  customer_first_name?: string | null; guests?: number | null; responsible?: string | null; printed_by?: string | null
  printed_at?: string; timezone?: string | null; rounds: KitchenRound[] }

/** Situação de cada rodada (round_service_state). */
export interface RoundState { order_id: string; round: number; status: string; printed_at: string | null; printed_by: string | null
  print_kind: 'printed' | 'moved' | null; kitchen_pending: boolean; served_at: string | null; served_by: string | null; served_note: string | null }

export interface KitchenTicketOptions { storeName: string; paper: Paper; copies?: number; addonGroups?: Record<string, string>; now?: Date }

const time = (iso: string | undefined | null, tz?: string | null) => {
  const d = new Date(iso ?? '')
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) })
}
const dateTime = (iso: string | undefined | null, tz?: string | null) => {
  const d = new Date(iso ?? '')
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) })
}

/** Destaque do ticket: "MESA 4", "COMANDA 07" (e o nome da comanda, se houver). */
export function placeLabel(p: Pick<KitchenPrint, 'table'>): string {
  const t = p.table
  if (!t) return 'COMANDA'
  return t.label.toUpperCase()
}

/** Rodadas novas (ainda não impressas) da comanda. */
export function pendingRounds(states: RoundState[] | null | undefined): RoundState[] {
  return (states ?? []).filter((s) => s.kitchen_pending)
}

/** Texto curto da impressão de uma rodada na tela. */
export function printedText(s: RoundState | undefined, fmtTime: (iso: string) => string): string | null {
  if (!s) return null
  if (s.print_kind === 'moved') return 'Já impressa na comanda de origem'
  if (s.printed_at) return `Impressa às ${fmtTime(s.printed_at)}${s.printed_by ? ` · ${s.printed_by}` : ''}`
  if (s.kitchen_pending) return 'Ainda não impressa para a cozinha'
  return null
}

/** Texto da entrega ao cliente na tela ("Entregue às 14:32 · Garçom Téo"). */
export function servedText(s: RoundState | undefined, fmtTime: (iso: string) => string): string | null {
  if (!s?.served_at) return null
  const who = s.served_by ? ` · ${s.served_by}` : ''
  return s.served_note === 'Conta da mesa fechada' ? `Entregue no fechamento da conta às ${fmtTime(s.served_at)}${who}`
    : `Entregue ao cliente às ${fmtTime(s.served_at)}${who}`
}

const roundsList = (v: unknown): string => {
  const n = Array.isArray(v) ? v.map(Number).filter((x) => x > 0) : []
  if (!n.length) return ''
  if (n.length === 1) return `Rodada ${n[0]}`
  return `Rodadas ${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`
}

/** Linha do tempo: eventos da fase 4 (null quando o tipo não é desta fase). */
export function kitchenEventText(kind: string, d: Record<string, unknown>): string | null {
  switch (kind) {
    case 'round_served': return `Rodada ${d.round ?? ''}${d.number != null ? ` (#${d.number})` : ''} entregue ao cliente`
    case 'kitchen_printed': {
      const r = roundsList(d.rounds)
      if (!r) return d.reprint ? 'Reimpressão para a cozinha' : 'Impressão para a cozinha'
      return `${r} ${d.reprint ? (r.startsWith('Rodadas') ? 'reimpressas' : 'reimpressa') : (r.startsWith('Rodadas') ? 'impressas' : 'impressa')} para a cozinha`
    }
    default: return null
  }
}

/** Mensagem depois de imprimir. */
export function printedToast(p: KitchenPrint): string {
  const r = roundsList(p.rounds.map((x) => x.round))
  const re = p.rounds.some((x) => x.reprint)
  return `${r} de ${p.table?.label ?? 'comanda'} ${re ? 'reenviada' + (p.rounds.length > 1 ? 's' : '') : 'enviada' + (p.rounds.length > 1 ? 's' : '')} para a impressora`
}

/** HTML do ticket: um bloco por rodada (cada um corta numa página própria), cópias conforme a configuração da loja. */
export function kitchenTicketHtml(p: KitchenPrint, opt: KitchenTicketOptions): string {
  const e = escapeHtml
  const tz = p.timezone ?? undefined
  const copies = Math.min(3, Math.max(1, Math.trunc(opt.copies ?? 1)))
  const place = placeLabel(p)
  const sub = p.table?.kind === 'tab' && p.table.name ? p.table.name : ''
  const block = (r: KitchenRound) => {
    const items = r.items.map((i) => `<div class="it"><p class="b l">${e(i.quantity)}x ${e(i.name)}</p>` +
      addonLines(i.addons?.map((a) => ({ id: a.id ?? undefined, name: a.name })) ?? null, opt.addonGroups).map((l) => `<p class="sub">${e(l)}</p>`).join('') +
      (i.notes?.trim() ? `<p class="sub obs">OBS: ${e(i.notes.trim())}</p>` : '') + '</div>').join('')
    return [
      '<div class="copy">',
      `<p class="c b">${e(opt.storeName)}</p>`,
      '<p class="c b">COZINHA</p>',
      r.reprint ? '<p class="c b">*** REIMPRESSÃO ***</p>' : '',
      `<div class="mode xl">${e(place)}</div>`,
      sub ? `<p class="c b">${e(sub)}</p>` : '',
      `<p class="c b l">RODADA ${e(r.round)} · Pedido #${e(r.number)}</p>`,
      `<p class="c">Lançada ${e(dateTime(r.created_at, tz))}</p>`,
      '<div class="hr"></div>',
      p.responsible ? `<p class="b">Atendimento: ${e(p.responsible)}</p>` : '',
      r.launched_by && r.launched_by !== p.responsible ? `<p>Lançada por: ${e(r.launched_by)}</p>` : '',
      p.customer_first_name ? `<p>Cliente: ${e(p.customer_first_name)}</p>` : '',
      p.guests ? `<p>Pessoas: ${e(p.guests)}</p>` : '',
      '<div class="hr"></div>',
      items,
      r.notes?.trim() ? `<div class="obs">OBS. DA RODADA: ${e(r.notes.trim())}</div>` : '',
      '<div class="hr"></div>',
      `<p class="c">Impresso às ${e(time(p.printed_at ?? (opt.now ?? new Date()).toISOString(), tz))}${p.printed_by ? ` por ${e(p.printed_by)}` : ''} - ORDENA</p>`,
      '</div>',
    ].join('')
  }
  const body = p.rounds.flatMap((r) => Array.from({ length: copies }, () => block(r))).join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Cozinha · ${e(p.table?.label ?? 'Comanda')}</title>` +
    `<style>${BASE_CSS}${paperCss(opt.paper)}</style></head><body>${body}</body></html>`
}
