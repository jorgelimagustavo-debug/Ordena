// "Minhas rotas" do entregador: endereço da parada para abrir no Google Maps/Waze ou copiar,
// localização da parada pelo código do talão e resumo da saída. Módulo puro (sem rede, banco ou DOM).
// Sem GPS, sem rastreamento e sem cálculo de distância ou rota: o ORDENA só entrega o endereço cadastrado
// ao app de mapas que o entregador escolher; a ordem das paradas é sempre a definida pela loja.
import { parseDispatchCode } from './dispatchCode'
import { todayIn } from './shiftReport'
import { OCCURRENCE, orderedStops, type Occurrence, type Run, type RunStop } from './dispatch'

type Addr = Record<string, string | null | undefined> | null | undefined
export interface StoreArea { city?: string | null; state?: string | null }

// eslint-disable-next-line no-control-regex -- de propósito: troca caracteres de controle por espaço
const clean = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
/** "s/n", "sn", "s.n.", "sem número", "sem numero" (sem número no imóvel). */
const NO_NUMBER = /^(s\s*[/.-]?\s*n\.?|sem\s+n[uú]mero|sem\s+n[ºo°]?)$/i
/** Número do imóvel: dígitos, com letra/complemento curto opcional (120, 120A, 120-B, 12/14, km 5). */
const HOUSE_NUMBER = /^(km\s*)?\d{1,6}([\s/-]?[a-z0-9]{1,4})?$/i

export interface StopAddressCheck {
  /** Pode abrir no app de mapas (rua e número válidos). */
  ok: boolean
  /** O que impede abrir no mapa (frases curtas, para a tela). */
  problems: string[]
  /** Avisos que não impedem (ex.: sem número, sem bairro). */
  warnings: string[]
  /** Texto buscado no Google Maps/Waze: rua, número, bairro, cidade e UF (sem complemento nem referência). */
  query: string
  /** Texto copiado: endereço completo numa linha, com complemento, cidade e UF. */
  copyText: string
}

/**
 * Valida o endereço cadastrado no pedido para navegação. Não corrige nada e não consulta serviço externo:
 * só decide se dá para mandar ao app de mapas e monta o texto. Cidade/UF vêm da loja quando o pedido não traz.
 */
export function checkStopAddress(a: Addr, area: StoreArea = {}): StopAddressCheck {
  const street = clean(a?.street)
  const number = clean(a?.number)
  const complement = clean(a?.complement)
  const hood = clean(a?.neighborhood)
  const city = clean(a?.city) || clean(area.city)
  const state = clean(a?.state) || clean(area.state)
  const problems: string[] = []
  const warnings: string[] = []

  if (!street) problems.push('falta a rua')
  else if (street.length < 3 || !/\p{L}/u.test(street)) problems.push('rua inválida')

  const noNumber = NO_NUMBER.test(number)
  if (!number) problems.push('falta o número')
  else if (!noNumber && !HOUSE_NUMBER.test(number)) problems.push('número inválido')
  else if (noNumber) warnings.push('Endereço sem número (s/n): confira a referência')

  if (!hood) warnings.push('Sem bairro no endereço')
  if (!city) warnings.push('Sem cidade: confira no mapa')

  const streetPart = street ? [street, noNumber ? 's/n' : number].filter(Boolean).join(', ') : ''
  const place = [city, state].filter(Boolean).join(' - ')
  const query = [streetPart, hood, place].filter(Boolean).join(', ')
  const copyText = [[streetPart, complement].filter(Boolean).join(' - '), hood, place].filter(Boolean).join(', ')
  return { ok: problems.length === 0, problems, warnings, query, copyText }
}

/** Frase curta para a tela: "Endereço incompleto: falta o número". */
export function addressProblemText(c: Pick<StopAddressCheck, 'problems'>): string {
  return c.problems.length ? `Endereço incompleto: ${c.problems.join(' e ')}` : ''
}

/** Link oficial de busca do Google Maps (abre o app no celular, quando instalado). Só o texto do endereço. */
export function googleMapsUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}

/** Link oficial do Waze para buscar o endereço e já oferecer a navegação. Só o texto do endereço. */
export function wazeUrl(query: string): string {
  return `https://waze.com/ul?q=${encodeURIComponent(query)}&navigate=yes`
}

// ---- Rotas do entregador -------------------------------------------------------------------------
/** Situação da saída para o entregador. */
export const COURIER_RUN_STATUS: Record<Run['status'], string> = {
  open: 'Em montagem', dispatched: 'Na rua', partial: 'Parcialmente concluída', closed: 'Concluída', cancelled: 'Desfeita' }

const FINAL = ['delivered', 'failed', 'cancelled']

/** Parada ainda com o entregador (a retirar ou em rota). */
export const stopActive = (s: Pick<RunStop, 'status'>) => s.status === 'assigned' || s.status === 'picked_up'

export interface RouteSummary { total: number; delivered: number; failed: number; cancelled: number; active: number; done: number
  /** Próxima parada da ordem da loja ainda com o entregador. */
  next: RunStop | null }
export function routeSummary(stops: RunStop[]): RouteSummary {
  const ord = orderedStops(stops)
  const count = (st: string) => ord.filter((s) => s.status === st).length
  const active = ord.filter(stopActive)
  return { total: ord.length, delivered: count('delivered'), failed: count('failed'), cancelled: count('cancelled'),
    active: active.length, done: ord.filter((s) => FINAL.includes(s.status)).length, next: active[0] ?? null }
}

/** "1 entregue · 1 não entregue · 1 a entregar" (só o que existe). */
export function routeProgressText(r: Pick<RouteSummary, 'delivered' | 'failed' | 'cancelled' | 'active'>): string {
  return [
    r.delivered ? `${r.delivered} ${r.delivered === 1 ? 'entregue' : 'entregues'}` : '',
    r.failed ? `${r.failed} não ${r.failed === 1 ? 'entregue' : 'entregues'}` : '',
    r.cancelled ? `${r.cancelled} ${r.cancelled === 1 ? 'cancelada' : 'canceladas'}` : '',
    r.active ? `${r.active} a entregar` : '',
  ].filter(Boolean).join(' · ')
}

/** Rótulo do desfecho da parada para o entregador. */
export function stopOutcome(s: Pick<RunStop, 'status' | 'occurrence'>): string {
  if (s.status === 'delivered') return 'Entregue'
  if (s.status === 'cancelled') return 'Cancelada'
  if (s.status === 'failed') return s.occurrence ? `Não entregue · ${OCCURRENCE[s.occurrence]}` : 'Não entregue'
  return s.status === 'picked_up' ? 'Em rota' : 'A retirar'
}

/** Os 4 motivos de ocorrência, na ordem da tela. */
export const OCCURRENCE_OPTIONS: { key: Occurrence; label: string; hint: string }[] = [
  { key: 'customer_absent', label: OCCURRENCE.customer_absent, hint: 'Ninguém atendeu no endereço' },
  { key: 'wrong_address', label: OCCURRENCE.wrong_address, hint: 'Endereço não existe ou está errado' },
  { key: 'refused', label: OCCURRENCE.refused, hint: 'O cliente não quis receber' },
  { key: 'delivery_problem', label: OCCURRENCE.delivery_problem, hint: 'Outro problema: explique na observação' },
]
export const isOccurrence = (v: unknown): v is Occurrence => typeof v === 'string' && v in OCCURRENCE

/** Resultado de procurar uma parada pelo código do talão (digitado ou lido pelo QR). */
export type StopLookup =
  | { kind: 'invalid' }
  | { kind: 'check'; number: number }
  | { kind: 'route'; number: number; run: Run; stop: RunStop }
  | { kind: 'single'; number: number; deliveryId: string }
  | { kind: 'missing'; number: number }

/**
 * Para onde o código leva: conferência (saída em montagem), parada da rota (saída na rua ou parcialmente
 * concluída), entrega avulsa ou "não está com você". A conferência tem prioridade: é o mesmo QR do balcão.
 */
export function lookupStop(code: string, runs: Run[], singles: { id: string; number: number }[] = []): StopLookup {
  const n = parseDispatchCode(code)
  if (n === null) return { kind: 'invalid' }
  for (const r of runs) {
    if (r.status !== 'open') continue
    if (r.stops.some((s) => s.order.number === n)) return { kind: 'check', number: n }
  }
  // rotas na rua primeiro; entre elas, a parada ainda ativa vence a já encerrada
  const route = runs.filter((r) => r.status === 'dispatched' || r.status === 'partial' || r.status === 'closed')
    .flatMap((r) => r.stops.filter((s) => s.order.number === n).map((s) => ({ r, s })))
    .sort((a, b) => Number(stopActive(b.s)) - Number(stopActive(a.s)) || Number(a.r.status === 'closed') - Number(b.r.status === 'closed'))[0]
  if (route) return { kind: 'route', number: n, run: route.r, stop: route.s }
  const single = singles.find((d) => d.number === n)
  if (single) return { kind: 'single', number: n, deliveryId: single.id }
  return { kind: 'missing', number: n }
}

// ---- Montagem das rotas a partir do que o entregador pode ler -------------------------------------
export interface MyDeliveryOrder { number: number; customer_name: string; customer_phone: string; address: Record<string, string> | null
  total: number; payment_method: string; payment_status: string; change_for: number | null; notes: string | null; status: string }
export interface MyDelivery { id: string; status: string; fee: number; assigned_at: string; delivered_at: string | null; order: MyDeliveryOrder }
/** Linha de `deliveries` visível ao próprio entregador (RLS). */
export interface MyDeliveryLink { id: string; run_id: string | null; run_position: number | null; checked_at: string | null
  occurrence: string | null; occurrence_at: string | null; picked_up_at?: string | null }
/** Linha de `delivery_runs` visível ao entregador da saída (RLS). */
export interface MyRunRow { id: string; code: string | null; status: Run['status']; created_at: string; dispatched_at: string | null
  closed_at: string | null; dispatch_channel?: 'store' | 'courier' | null; courier_id?: string }

/**
 * Junta as entregas do entregador (com o pedido) às saídas a que pertencem. Saída que o entregador não
 * consegue ler (ex.: nova tentativa passada a ele numa saída de outro) fica de fora e a entrega segue avulsa.
 */
export function composeRoutes(deliveries: MyDelivery[], links: MyDeliveryLink[], runs: MyRunRow[]): { runs: Run[]; singles: MyDelivery[] } {
  const link = new Map(links.map((l) => [l.id, l]))
  const byRun = new Map(runs.map((r) => [r.id, { ...r, stops: [] as RunStop[] } as Run]))
  const singles: MyDelivery[] = []
  for (const d of deliveries) {
    const l = link.get(d.id)
    const r = l?.run_id ? byRun.get(l.run_id) : undefined
    if (!l || !r) { singles.push(d); continue }
    r.stops.push({ delivery_id: d.id, position: l.run_position ?? 999, status: d.status, checked: !!l.checked_at,
      code: '', order: { id: d.id, ...d.order }, occurrence: isOccurrence(l.occurrence) ? l.occurrence : null, occurrence_at: l.occurrence_at })
  }
  const out = [...byRun.values()].filter((r) => r.stops.length > 0).map((r) => ({ ...r, stops: orderedStops(r.stops) }))
  return { runs: out, singles }
}

/** Mesmo dia no fuso da loja (não no do aparelho): depois das 21h de Brasília, um aparelho em UTC já está no dia seguinte. */
export function sameStoreDay(iso: string | null | undefined, timeZone: string, now: number = Date.now()): boolean {
  if (!iso) return false
  const t = Date.parse(iso)
  return !Number.isNaN(t) && todayIn(timeZone, t) === todayIn(timeZone, now)
}
