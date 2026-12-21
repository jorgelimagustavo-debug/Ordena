// Peças da tela de Início (redesign). Só apresentação: os números chegam prontos da página (Dashboard.tsx)
// e os cálculos ficam em src/lib/dashboard.ts. Mesma linguagem nos dois tamanhos: o celular prioriza ação,
// o computador prioriza visão (as duas montagens estão em Dashboard.tsx).
import type { ComponentType, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ChefHat, CircleCheck, ClipboardList, Clock, Info, Plus, Share2, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react'
import { cn } from '@/components/ui'
import { notify } from '@/lib/notify'
import { money, ORDER_STATUS, FULFILLMENT } from '@/lib/format'
import { dayLabel, firstName, minutesText, type AttentionItem, type DayPoint } from '@/lib/dashboard'

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** Superfície padrão do Início: cartão branco, cantos arredondados e sombra sutil. */
export function Panel({ title, actions, children, className, labelledBy }: { title?: ReactNode; actions?: ReactNode; children: ReactNode
  className?: string; labelledBy?: string }) {
  return (
    <section aria-labelledby={labelledBy} className={cn('min-w-0 rounded-sheet border border-line bg-white shadow-e1', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-4 sm:px-5">
          {title && <h2 id={labelledBy} className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-2 text-sm">{actions}</div>}
        </header>
      )}
      <div className="p-4 sm:px-5">{children}</div>
    </section>
  )
}

/** Situação da loja: aberta (verde), pedidos pausados (laranja) ou fechada (vermelho). */
export function StoreStatus({ isOpen, paused, pausedLabel }: { isOpen: boolean; paused: boolean; pausedLabel?: string | null }) {
  const s = paused ? { text: `Pedidos pausados${pausedLabel ? ` ${pausedLabel}` : ''}`, cls: 'bg-warning-50 text-warning-800 ring-warning-200', dot: 'bg-warning-500' }
    : isOpen ? { text: 'Loja aberta', cls: 'bg-success-50 text-success-700 ring-success-200', dot: 'bg-success-500' }
    : { text: 'Loja fechada', cls: 'bg-danger-50 text-danger-700 ring-danger-200', dot: 'bg-danger-500' }
  return (
    <span data-testid="status-loja" className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset', s.cls)}>
      <span className={cn('size-2 rounded-full', s.dot)} aria-hidden />{s.text}
    </span>
  )
}

/** Compartilhar o link da loja pública: menu nativo do celular quando existe; senão, copia o link. */
export async function shareStore(name: string, url: string) {
  try {
    if (typeof navigator !== 'undefined' && navigator.share) { await navigator.share({ title: name, text: `Faça seu pedido na ${name}`, url }); return }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return // a pessoa fechou o menu de compartilhar
  }
  await notify.copy(url, { success: 'Link da loja copiado', kind: 'store_link' })
}

const actionCls = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-control px-4 text-sm font-semibold transition-colors duration-150'
export const primaryCls = cn(actionCls, 'bg-ink text-white hover:bg-stone-800')
export const secondaryCls = cn(actionCls, 'border border-line bg-white text-ink shadow-e1 hover:bg-stone-50')

/** Ações rápidas do celular: três botões do mesmo tamanho, ícone sobre o texto (alvo grande para o dedo). */
export function QuickActions({ base, canCreate, canOrders, onShare }: { base: string; canCreate: boolean; canOrders: boolean; onShare: () => void }) {
  const tile = 'flex min-h-16 flex-col items-center justify-center gap-1 rounded-sheet px-2 py-2 text-center text-[13px] font-semibold leading-tight transition-colors duration-150'
  const light = cn(tile, 'border border-line bg-white text-ink shadow-e1 hover:bg-stone-50')
  return (
    <div role="group" aria-label="Ações rápidas" className="grid auto-cols-fr grid-flow-col gap-2">
      {canCreate && <Link to={`${base}/pedidos?novo=1`} className={cn(tile, 'bg-ink text-white hover:bg-stone-800')}><Plus className="size-5" aria-hidden />Novo pedido</Link>}
      {canOrders && <Link to={`${base}/pedidos`} className={light}><ClipboardList className="size-5" aria-hidden />Ver pedidos</Link>}
      <button type="button" onClick={onShare} className={light}><Share2 className="size-5" aria-hidden />Compartilhar loja</button>
    </div>
  )
}

/** Indicador do dia. Sem dado: "—" (nunca um zero inventado). */
export function Metric({ label, value, hint, trend, icon: I, tone = 'neutral', testId, className }: { label: string; value: ReactNode | null
  hint?: ReactNode; trend?: 'up' | 'down' | 'flat'; icon?: Icon; tone?: 'neutral' | 'alert'; testId?: string; className?: string }) {
  const alert = tone === 'alert'
  return (
    <div data-testid={testId} className={cn('min-w-0 rounded-sheet border bg-white p-4 shadow-e1', alert ? 'border-brand-500 bg-brand-50' : 'border-line', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className={cn('truncate text-xs font-medium', alert ? 'text-brand-700' : 'text-stone-500')}>{label}</p>
        {I && <I className={cn('size-4 shrink-0', alert ? 'text-brand-600' : 'text-stone-400')} aria-hidden />}
      </div>
      <p className={cn('tabular mt-1.5 truncate text-[22px] font-bold leading-tight tracking-tight lg:text-2xl', alert ? 'text-brand-700' : 'text-ink')}>{value ?? '—'}</p>
      {hint && (
        <p className={cn('mt-1 flex items-center gap-1 truncate text-xs',
          trend === 'up' ? 'text-success-700' : trend === 'down' ? 'text-danger-700' : alert ? 'text-brand-700' : 'text-stone-500')}>
          {trend === 'up' && <TrendingUp className="size-3.5 shrink-0" aria-hidden />}
          {trend === 'down' && <TrendingDown className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{hint}</span>
        </p>
      )}
    </div>
  )
}

/** Destaque do celular: pedidos esperando confirmação (laranja quando há algum). */
export function PendingHero({ count, oldest, to, canConfirm }: { count: number; oldest: number | null; to: string; canConfirm: boolean }) {
  if (count === 0) {
    return (
      <div data-testid="aguardando" className="flex items-center gap-3 rounded-sheet border border-line bg-white p-4 shadow-e1">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-success-50"><CircleCheck className="size-5 text-success-700" aria-hidden /></span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-stone-500">Aguardando confirmação</p>
          <p className="text-sm font-semibold text-ink">Nenhum pedido esperando agora</p>
        </div>
      </div>
    )
  }
  return (
    <div data-testid="aguardando" role="status" className="rounded-sheet border border-brand-500 bg-brand-50 p-4 shadow-e1">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Aguardando confirmação</p>
          <p className="tabular mt-1 text-4xl font-bold leading-none tracking-tight text-brand-700">{count}</p>
          <p className="mt-1.5 flex items-center gap-1 text-sm text-brand-700">
            <Clock className="size-4 shrink-0" aria-hidden />
            {oldest == null ? (count === 1 ? 'pedido esperando' : 'pedidos esperando') : `O mais antigo chegou ${minutesText(oldest)}`}
          </p>
        </div>
        <span className="relative mt-1 flex size-3" aria-hidden>
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-500 opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-3 rounded-full bg-brand-600" />
        </span>
      </div>
      <Link to={to} className={cn(actionCls, 'mt-3 w-full bg-brand-600 text-white hover:bg-brand-700')}>
        {canConfirm ? 'Confirmar pedidos agora' : 'Ver pedidos'}<ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  )
}

/** Dia zerado: convite para divulgar a loja, com o link à vista. */
export function EmptyToday({ url, onShare }: { url: string; onShare: () => void }) {
  return (
    <section aria-labelledby="sem-pedidos" className="rounded-sheet border border-dashed border-line-strong/40 bg-white p-5 text-center shadow-e1 lg:flex lg:items-center lg:gap-5 lg:text-left">
      <span className="mx-auto grid size-12 shrink-0 place-items-center rounded-full bg-stone-100 lg:mx-0"><ClipboardList className="size-6 text-stone-500" aria-hidden /></span>
      <div className="mt-3 min-w-0 flex-1 lg:mt-0">
        <h2 id="sem-pedidos" className="text-base font-semibold text-ink">Nenhum pedido ainda hoje</h2>
        <p className="mt-1 text-sm text-stone-600">Divulgue o link da sua loja no WhatsApp e nas redes. Os pedidos aparecem aqui assim que chegarem.</p>
        <p className="mt-2 truncate text-xs text-stone-500"><span className="sr-only">Link da loja: </span>{url.replace(/^https?:\/\//, '')}</p>
      </div>
      <button type="button" onClick={onShare} className={cn(actionCls, 'mt-4 w-full bg-success-700 text-white hover:bg-success-800 lg:mt-0 lg:w-auto')}>
        <Share2 className="size-4" aria-hidden />Compartilhar loja pública
      </button>
    </section>
  )
}

/** Barras de vendas por dia; hoje em destaque. A tabela escondida repete os valores para leitores de tela. */
export function SalesChart({ days, caption }: { days: DayPoint[]; caption: string }) {
  const long = days.length > 10
  const max = Math.max(1, ...days.map((d) => d.sales))
  const empty = days.every((d) => d.sales === 0)
  const last = days.length - 1
  return (
    <div>
      {empty && <p className="mb-2 text-sm text-stone-500">Ainda não há vendas nesse período. Assim que os pedidos chegarem, o gráfico se preenche sozinho.</p>}
      {/* role img + nome: o mesmo contrato do gráfico antigo; os valores ficam na tabela para leitor de tela logo abaixo */}
      <div role="img" aria-label={caption} className={cn('flex h-44 items-end', long ? 'gap-[3px]' : 'gap-2 sm:gap-3')} data-testid="grafico-vendas">
        {days.map((d, i) => (
          <div key={d.day} className="group flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
            <div className="relative flex w-full flex-1 items-end">
              {i === last && !long && d.sales > 0 && (
                <span className="tabular absolute inset-x-0 -top-0.5 -translate-y-full truncate text-center text-[10px] font-semibold text-ink">{money(d.sales).replace(/,\d\d$/, '')}</span>
              )}
              <div title={`${dayLabel(d.day, false)} ${d.day.slice(8)}/${d.day.slice(5, 7)}: ${money(d.sales)} · ${d.orders} ${d.orders === 1 ? 'pedido' : 'pedidos'}`}
                className={cn('w-full rounded-t-md transition-colors', i === last ? 'bg-ink' : 'bg-stone-200 group-hover:bg-stone-300')}
                style={{ height: `${(d.sales / max) * 100}%`, minHeight: 3 }} />
            </div>
            <span className={cn('text-[10px] leading-none', i === last ? 'font-semibold text-ink' : 'text-stone-500', long && i % 5 !== last % 5 && 'invisible')}>
              {i === last ? 'Hoje' : dayLabel(d.day, long)}
            </span>
          </div>
        ))}
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead><tr><th>Dia</th><th>Pedidos</th><th>Vendas</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.day.split('-').reverse().join('/')}</td><td>{d.orders}</td><td>{money(d.sales)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

const TONE: Record<AttentionItem['tone'], { box: string; icon: Icon; ic: string; label: string }> = {
  danger: { box: 'border-l-danger-600 bg-danger-50/60', icon: TriangleAlert, ic: 'text-danger-700', label: 'Prioridade alta' },
  warning: { box: 'border-l-brand-600 bg-brand-50/70', icon: Clock, ic: 'text-brand-700', label: 'Atenção' },
  info: { box: 'border-l-stone-300 bg-white', icon: ChefHat, ic: 'text-stone-500', label: 'Andamento' },
}

/** Itens de ação (pedidos a confirmar, cozinha), no mesmo formato dos alertas do Radar. */
export function AttentionList({ items, base }: { items: AttentionItem[]; base: string }) {
  if (!items.length) return null
  return (
    <ul className="space-y-2" aria-label="Pedidos e cozinha">
      {items.map((a) => {
        const ui = TONE[a.tone]
        return (
          <li key={a.key} data-testid={`atencao-${a.key}`} className={cn('flex items-start gap-3 rounded-control border border-line border-l-4 p-3', ui.box)}>
            <ui.icon className={cn('mt-0.5 size-5 shrink-0', ui.ic)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink"><span className="sr-only">{ui.label}: </span>{a.title}</p>
              <p className="text-xs text-stone-600">{a.detail}</p>
            </div>
            <Link to={`${base}/${a.to}`} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-control px-2 text-sm font-medium text-ink underline-offset-2 hover:underline">
              {a.cta}<ArrowRight className="size-4" aria-hidden /></Link>
          </li>
        )
      })}
    </ul>
  )
}

export interface RecentOrder { id: string; number: number; status: string; total: number | string; fulfillment: string; created_at: string; customer_name: string | null }

const STATUS_DOT: Record<string, string> = {
  pending: 'bg-brand-500', confirmed: 'bg-info-600', preparing: 'bg-violet-500', ready: 'bg-teal-500',
  out_for_delivery: 'bg-sky-500', delivered: 'bg-success-500', cancelled: 'bg-danger-500',
}

/** Últimos pedidos: número, cliente (primeiro nome), tipo, hora, situação e total. Cada linha abre o pedido. */
export function RecentOrders({ rows, base, mobileLimit }: { rows: RecentOrder[]; base: string; mobileLimit?: number }) {
  if (!rows.length) return <p className="text-sm text-stone-500">Os pedidos de hoje vão aparecer aqui.</p>
  return (
    <ul className="-mx-2 divide-y divide-stone-100" aria-label="Últimos pedidos">
      {rows.map((o, i) => {
        const st = ORDER_STATUS[o.status]
        const time = new Date(o.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        return (
          <li key={o.id} className={cn(mobileLimit != null && i >= mobileLimit && 'max-lg:hidden')}>
            <Link to={`${base}/pedidos?pedido=${o.id}`} className="flex min-h-12 items-center gap-3 rounded-control px-2 py-2 hover:bg-stone-50">
              <span className="tabular w-14 shrink-0 text-sm font-bold text-ink">#{o.number}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{firstName(o.customer_name) || 'Cliente'}</span>
                <span className="block truncate text-xs text-stone-500">{FULFILLMENT[o.fulfillment] ?? o.fulfillment} · {time}</span>
              </span>
              <span className="hidden items-center gap-1.5 text-xs text-stone-600 sm:inline-flex">
                <span className={cn('size-2 rounded-full', STATUS_DOT[o.status] ?? 'bg-stone-400')} aria-hidden />{st?.label ?? o.status}
              </span>
              <span className={cn('tabular w-24 shrink-0 text-right text-sm font-semibold', o.status === 'cancelled' ? 'text-stone-400 line-through' : 'text-ink')}>
                {money(o.total)}<span className="sr-only">{`, ${st?.label ?? o.status}`}</span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export function InfoNote({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-1.5 text-xs text-stone-500"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />{children}</p>
}
