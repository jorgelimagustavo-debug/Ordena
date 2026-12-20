// Cálculos da tela de Início (redesign): só funções puras, testadas em dashboard.test.ts.
// Os dados vêm das mesmas fontes de antes: dashboard_summary (hoje), report_sales (7/30 dias, exige reports.view)
// e a lista de pedidos em aberto do Radar (RLS por loja). Nada aqui inventa número: sem dado, devolve null.
import { addDays } from './shiftReport'

export type Period = 'today' | '7d' | '30d'
export const PERIOD_LABEL: Record<Period, string> = { today: 'Hoje', '7d': '7 dias', '30d': '30 dias' }

export interface DayPoint { day: string; orders: number; sales: number }

/** Intervalo (datas no fuso da loja, inclusivo) de cada período. "Hoje" mostra o gráfico de 7 dias. */
export function periodRange(today: string, period: Period): { from: string; to: string } {
  const days = period === '30d' ? 30 : 7
  return { from: addDays(today, -(days - 1)), to: today }
}

/** Série contínua de dias (o report_sales só devolve os dias com venda): os dias sem venda entram com zero. */
export function fillDays(rows: { day: string; orders: number | string; sales: number | string }[], from: string, to: string): DayPoint[] {
  const by = new Map(rows.map((r) => [String(r.day).slice(0, 10), r]))
  const out: DayPoint[] = []
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) {
    const r = by.get(d)
    out.push({ day: d, orders: Number(r?.orders ?? 0), sales: Number(r?.sales ?? 0) })
  }
  return out
}

/** Ticket médio: vendas ÷ pedidos (null sem pedidos, para não mostrar R$ 0,00 como se fosse real). */
export const avgTicket = (sales: number | string, orders: number | string): number | null =>
  Number(orders) > 0 ? Math.round((Number(sales) / Number(orders)) * 100) / 100 : null

/** Comparação com o dia anterior ("+12% vs ontem"). Sem base (ontem zerado), não compara. */
export function versus(current: number, previous: number, label = 'ontem'): { text: string; trend: 'up' | 'down' | 'flat' } | null {
  if (!(previous > 0)) return null
  const pct = Math.round(((current - previous) / previous) * 100)
  if (pct === 0) return { text: `igual a ${label}`, trend: 'flat' }
  return { text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)}% vs ${label}`, trend: pct > 0 ? 'up' : 'down' }
}

/** Soma de um período a partir da série diária. */
export function totals(days: DayPoint[]): { orders: number; sales: number } {
  return days.reduce((a, d) => ({ orders: a.orders + d.orders, sales: a.sales + d.sales }), { orders: 0, sales: 0 })
}

export interface OpenOrder { id: string; number: number; status: string; created_at: string }

/** Situação da cozinha a partir dos pedidos em aberto. "Em preparo" = confirmados + em preparo. */
export function kitchenCounts(open: OpenOrder[] | null | undefined) {
  const c = { pending: 0, preparing: 0, ready: 0, out: 0 }
  for (const o of open ?? []) {
    if (o.status === 'pending') c.pending++
    else if (o.status === 'confirmed' || o.status === 'preparing') c.preparing++
    else if (o.status === 'ready') c.ready++
    else if (o.status === 'out_for_delivery') c.out++
  }
  return c
}

/** Minutos desde o pedido pendente mais antigo (null se não há pendentes). */
export function oldestPendingMinutes(open: OpenOrder[] | null | undefined, now: number): number | null {
  const ts = (open ?? []).filter((o) => o.status === 'pending').map((o) => Date.parse(o.created_at)).filter((n) => !Number.isNaN(n))
  if (!ts.length) return null
  return Math.max(0, Math.floor((now - Math.min(...ts)) / 60_000))
}

export const minutesText = (m: number) => (m < 1 ? 'agora há pouco' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim())

export type AttentionTone = 'danger' | 'warning' | 'info'
export interface AttentionItem { key: string; tone: AttentionTone; title: string; detail: string; to: string; cta: string }

/**
 * Lista "O que precisa de atenção agora": pedidos a confirmar e cozinha.
 * Atrasados e cardápio continuam vindo do ORDENA Radar, na mesma caixa (sem contar duas vezes).
 */
export function attentionItems(a: { pending: number; oldestPending: number | null
  preparing: number; ready: number; canKitchen: boolean }): AttentionItem[] {
  const out: AttentionItem[] = []
  if (a.pending > 0) {
    out.push({ key: 'pending', tone: (a.oldestPending ?? 0) >= 10 ? 'danger' : 'warning',
      title: a.pending === 1 ? '1 pedido aguardando confirmação' : `${a.pending} pedidos aguardando confirmação`,
      detail: a.oldestPending == null ? 'Confirme para a cozinha começar.' : `O mais antigo chegou ${minutesText(a.oldestPending)}.`,
      to: 'pedidos', cta: 'Confirmar' })
  }
  if (a.preparing > 0 || a.ready > 0) {
    const parts = [a.preparing && `${a.preparing} em preparo`, a.ready && `${a.ready} ${a.ready === 1 ? 'pronto' : 'prontos'} para sair`].filter(Boolean)
    out.push({ key: 'kitchen', tone: 'info', title: `Cozinha: ${parts.join(' · ')}`,
      detail: a.ready > 0 ? 'Há pedido pronto esperando retirada ou entrega.' : 'Acompanhe o andamento na tela da cozinha.',
      to: a.canKitchen ? 'cozinha' : 'pedidos', cta: a.canKitchen ? 'Abrir cozinha' : 'Ver pedidos' })
  }
  return out
}

/** Rótulo curto do dia para o eixo do gráfico: dia da semana (7 dias) ou dia do mês (30 dias). */
export function dayLabel(day: string, long: boolean): string {
  const d = new Date(`${day}T12:00:00Z`)
  return long ? String(d.getUTCDate()) : d.toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')
}

export const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? ''
