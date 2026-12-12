// Despacho de entregas em lote ("saída"): código do talão, link do QR, folha da saída e aviso por WhatsApp.
// Módulo puro (sem rede, banco ou DOM). O cálculo do dígito é o mesmo do banco (private.dispatch_check_digit).
// Nada de GPS ou distância: a ordem das paradas é sempre a definida pela loja.
import { BASE_CSS, changeDue, escapeHtml, fmtDateTime, fmtMoney, fmtPhone, PAYMENT, paperCss, type Paper } from './ticket'
import { waText } from './whatsapp'

export { CHECK_PARAM, dispatchCheckDigit, dispatchCode, dispatchLink, parseDispatchCode } from './dispatchCode'

// ---- Folha da saída ------------------------------------------------------------------------------
export interface RunStopOrder { id: string; number: number; customer_name: string; customer_phone?: string | null
  address: Record<string, string | null | undefined> | null; total: number | string; payment_method: string
  payment_status?: string | null; change_for: number | string | null; notes?: string | null; status?: string }
export type Occurrence = 'customer_absent' | 'wrong_address' | 'refused' | 'delivery_problem'
export interface RunStop { delivery_id: string; position: number; status: string; checked: boolean; code: string; order: RunStopOrder
  occurrence?: Occurrence | null; occurrence_at?: string | null }
export interface Run { id: string; status: 'open' | 'dispatched' | 'partial' | 'closed' | 'cancelled'; created_at: string
  dispatched_at: string | null; closed_at: string | null; stops: RunStop[]
  /** Código público da saída na loja (LOTE-0001). Só identificação: o acesso usa o id e as permissões. */
  code?: string | null; courier_id?: string; created_by?: string | null; dispatched_by?: string | null; dispatch_channel?: 'store' | 'courier' | null }

export const RUN_STATUS: Record<Run['status'], string> = {
  open: 'Em montagem', dispatched: 'Na rua', partial: 'Parcialmente concluída', closed: 'Concluída', cancelled: 'Desfeita' }

export const OCCURRENCE: Record<Occurrence, string> = {
  customer_absent: 'Cliente ausente', wrong_address: 'Endereço incorreto', refused: 'Recusada', delivery_problem: 'Problema na entrega' }

/** Estado da saída como o lojista entende (especificação): em montagem / aguardando despacho / na rua / em andamento / … */
export function runStage(run: Pick<Run, 'status' | 'stops'>): string {
  if (run.status === 'open') return run.stops.length > 0 && run.stops.every((s) => s.checked) ? 'Aguardando despacho' : 'Em montagem'
  if (run.status === 'dispatched') return run.stops.some((s) => ['delivered', 'failed', 'cancelled'].includes(s.status)) ? 'Em andamento' : 'Despachada'
  return RUN_STATUS[run.status]
}

/** Parada "não entregue" que ainda pede uma decisão da loja (pedido não cancelado nem entregue). */
export function stopPending(s: RunStop): boolean {
  return s.status === 'failed' && s.order.status !== 'cancelled' && s.order.status !== 'delivered'
}

/** Bairro do endereço (texto livre do cliente), normalizado só para agrupar. */
export function neighborhoodOf(a: RunStopOrder['address']): string {
  return String(a?.neighborhood ?? '').trim().replace(/\s+/g, ' ')
}

/**
 * Sugestões de agrupamento por bairro (ou região): só junta pedidos com o mesmo bairro digitado,
 * sem distância nem GPS. Grupos com 2+ pedidos, maiores primeiro; empate pelo nome.
 */
export function groupSuggestions<T>(items: T[], keyOf: (x: T) => string): { key: string; items: T[] }[] {
  const m = new Map<string, { key: string; items: T[] }>()
  for (const x of items) {
    const label = keyOf(x).trim()
    if (!label) continue
    const k = label.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const g = m.get(k) ?? { key: label, items: [] }
    g.items.push(x)
    m.set(k, g)
  }
  return [...m.values()].filter((g) => g.items.length > 1).sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key, 'pt-BR'))
}

/** Endereço numa linha (rua, número, complemento, bairro). */
export function stopAddress(a: RunStopOrder['address']): string {
  const x = a ?? {}
  return [[x.street, x.number].filter(Boolean).join(', '), x.complement, x.neighborhood].filter((v) => v && String(v).trim()).join(' - ')
}

/** Quanto o entregador cobra na parada (0 se já pago). */
export function stopToCollect(o: Pick<RunStopOrder, 'total' | 'payment_status'>): number {
  return o.payment_status === 'paid' ? 0 : Number(o.total ?? 0)
}

/** Totais da saída: paradas, a cobrar (geral e em dinheiro) e troco a levar. */
export function runTotals(stops: RunStop[]) {
  let collect = 0; let cash = 0; let change = 0
  for (const s of stops) {
    const c = stopToCollect(s.order)
    collect += c
    if (c > 0 && s.order.payment_method === 'cash') {
      cash += c
      change += changeDue('cash', s.order.total, s.order.change_for) ?? 0
    }
  }
  const r = (v: number) => Math.round(v * 100) / 100
  return { stops: stops.length, collect: r(collect), cash: r(cash), change: r(change) }
}

/** Paradas na ordem da loja (posição; empate pelo número do pedido). */
export function orderedStops(stops: RunStop[]): RunStop[] {
  return [...stops].sort((a, b) => a.position - b.position || a.order.number - b.order.number)
}

/** Folha impressa da saída: uma linha por parada, na ordem da loja, com o que cobrar. */
export function runSheetHtml(run: Run, opt: { storeName: string; courierName: string; paper: Paper; printedAt?: Date; timeZone?: string }): string {
  const e = escapeHtml
  const stops = orderedStops(run.stops)
  const t = runTotals(stops)
  const rows = stops.map((s) => {
    const o = s.order
    const c = stopToCollect(o)
    const due = c > 0 ? changeDue(o.payment_method, o.total, o.change_for) : null
    const ref = o.address?.reference?.trim()
    return `<div class="it"><div class="row b l"><span>${e(s.position)}. #${e(o.number)}</span><span>${e(s.code)}</span></div>` +
      `<p class="b">${e(o.customer_name)}${o.customer_phone ? ` - ${e(fmtPhone(o.customer_phone))}` : ''}</p>` +
      (stopAddress(o.address) ? `<p>${e(stopAddress(o.address))}</p>` : '') +
      (ref ? `<p>Ref.: ${e(ref)}</p>` : '') +
      `<p class="b">${c > 0 ? `Cobrar <span class="n">${e(fmtMoney(c))}</span> - ${e(PAYMENT[o.payment_method] ?? o.payment_method)}` : 'Já pago: não cobrar'}</p>` +
      (due != null ? `<p>Troco para <span class="n">${e(fmtMoney(o.change_for))}</span> - levar <span class="n">${e(fmtMoney(due))}</span></p>` : '') +
      (o.notes?.trim() ? `<p class="sub b">Obs: ${e(o.notes.trim())}</p>` : '') +
      '<p class="sub">[ ] entregue&nbsp;&nbsp;[ ] não entregue</p></div><div class="hr"></div>'
  }).join('')
  const body = [
    `<p class="c b l">${e(opt.storeName)}</p>`,
    '<p class="c xl">SAÍDA DE ENTREGAS</p>',
    run.code ? `<p class="c xl b">${e(run.code)}</p>` : '',
    `<div class="mode">${e(opt.courierName)} - ${e(t.stops)} ${t.stops === 1 ? 'parada' : 'paradas'}</div>`,
    `<p class="c">${e(fmtDateTime(run.dispatched_at ?? run.created_at, opt.timeZone))}${run.status === 'open' ? ' - em montagem' : ''}</p>`,
    '<div class="hr"></div>', rows,
    `<div class="row b"><span>A cobrar</span><span>${e(fmtMoney(t.collect))}</span></div>`,
    t.cash > 0 ? `<div class="row"><span>Em dinheiro</span><span>${e(fmtMoney(t.cash))}</span></div>` : '',
    t.change > 0 ? `<div class="row"><span>Troco a levar</span><span>${e(fmtMoney(t.change))}</span></div>` : '',
    '<div class="hr"></div>',
    '<p class="c">Ordem definida pela loja (sem GPS).</p>',
    `<p class="c">Impresso em ${e(fmtDateTime((opt.printedAt ?? new Date()).toISOString(), opt.timeZone))} - ORDENA</p>`,
  ].join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Saída${run.code ? ` ${e(run.code)}` : ''} - ${e(opt.courierName)}</title>` +
    `<style>${BASE_CSS}${paperCss(opt.paper)}</style></head><body>${body}</body></html>`
}

// ---- Aviso ao cliente depois da saída (link wa.me; nada é enviado automaticamente) ----------------
/** Mensagem "saiu para entrega" com a posição na rota. Sem previsão de horário (não há GPS). */
export function runNoticeMessage(customerName: string, orderNumber: number, position: number, total: number, storeName?: string | null): string {
  const name = waText(customerName).split(' ')[0] || 'cliente'
  const store = waText(storeName ?? '', 80)
  const where = total > 1
    ? (position === 1 ? 'Você é a próxima parada do entregador.' : `Você é a ${Math.trunc(position)}ª parada de ${Math.trunc(total)} da rota.`)
    : 'O entregador está indo direto até você.'
  return `*${name}*, seu *Pedido #${Math.trunc(orderNumber)}*${store ? ` da *${store}*` : ''} acabou de sair para entrega! ${where} ` +
    'Fique atento ao celular e à campainha/portão. Qualquer coisa, é só chamar por aqui.'
}

// ---- Central de Despacho (regras de exibição; as regras de negócio ficam no banco) ----------------
/** Faixas de horário do filtro: tempo desde a criação do pedido. */
export type AgeBucket = 'all' | 'lt15' | '15to30' | 'gt30'
export const AGE_BUCKET: Record<AgeBucket, string> = { all: 'Qualquer horário', lt15: 'Até 15 min', '15to30': '15 a 30 min', gt30: 'Mais de 30 min' }
export function minutesSince(iso: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000))
}
export function inAgeBucket(iso: string, b: AgeBucket, now: Date = new Date()): boolean {
  if (b === 'all') return true
  const m = minutesSince(iso, now)
  return b === 'lt15' ? m < 15 : b === '15to30' ? m >= 15 && m <= 30 : m > 30
}

/** Situação do entregador na Central: em montagem, na rua (lote ou entrega avulsa) ou livre. */
export type CourierState = { kind: 'free' | 'assembling' | 'out' | 'single'; label: string; runCode?: string | null; runId?: string; pending?: number }
export function courierState(courierId: string,
  runs: { id: string; status: Run['status']; courier_id: string; code?: string | null; pending?: number }[],
  singles: { courier_id: string; status: string; run_id?: string | null }[]): CourierState {
  const mine = runs.filter((r) => r.courier_id === courierId)
  const out = mine.find((r) => r.status === 'dispatched')
  const open = mine.find((r) => r.status === 'open')
  const pending = mine.filter((r) => r.status === 'partial').reduce((n, r) => n + (r.pending ?? 1), 0)
  if (out) return { kind: 'out', label: `Na rua · ${out.code ?? 'saída'}`, runCode: out.code, runId: out.id, pending }
  if (singles.some((d) => d.courier_id === courierId && d.status === 'picked_up' && !d.run_id)) return { kind: 'single', label: 'Em entrega avulsa', pending }
  if (open) return { kind: 'assembling', label: `Montando ${open.code ?? 'saída'}`, runCode: open.code, runId: open.id, pending }
  return { kind: 'free', label: 'Livre', pending }
}
