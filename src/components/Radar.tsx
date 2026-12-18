// Peças visuais do ORDENA Radar (ORDENA Insight). Só apresentação: os dados chegam prontos de useRadar.
import { Link } from 'react-router-dom'
import { ArrowRight, CircleCheck, Info, OctagonAlert, TriangleAlert } from 'lucide-react'
import { cn } from '@/components/ui'
import type { Level, RadarAlert } from '@/lib/radar'

export const LEVEL_UI: Record<Level, { label: string; icon: typeof Info; box: string; icon_cls: string; badge: string }> = {
  critical: { label: 'Prioridade alta', icon: OctagonAlert, box: 'border-l-danger-600 bg-danger-50/60', icon_cls: 'text-danger-700', badge: 'bg-danger-50 text-danger-700' },
  warning: { label: 'Atenção', icon: TriangleAlert, box: 'border-l-warning-600 bg-warning-50/60', icon_cls: 'text-warning-800', badge: 'bg-warning-50 text-warning-800' },
  info: { label: 'Sugestão', icon: Info, box: 'border-l-stone-300 bg-white', icon_cls: 'text-stone-500', badge: 'bg-stone-100 text-stone-700' },
}

export function LevelBadge({ level }: { level: Level }) {
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', LEVEL_UI[level].badge)}>{LEVEL_UI[level].label}</span>
}

/** Lista de alertas agrupados; cada um leva à tela onde se resolve. */
export function AlertList({ alerts, base, limit, onSelect }: { alerts: RadarAlert[]; base: string; limit?: number
  onSelect?: (target: RadarAlert['target']) => void }) {
  if (!alerts.length) return <AllClear />
  const shown = limit ? alerts.slice(0, limit) : alerts
  return (
    <ul className="space-y-2" aria-label="Alertas do Radar">
      {shown.map((a) => {
        const ui = LEVEL_UI[a.level]
        const Icon = ui.icon
        const to = a.target === 'orders' ? `${base}/pedidos` : `${base}/cardapio`
        return (
          <li key={a.key} data-testid={`radar-alert-${a.key}`} className={cn('flex items-start gap-3 rounded-control border border-line border-l-4 p-3', ui.box)}>
            <Icon className={cn('mt-0.5 size-5 shrink-0', ui.icon_cls)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink"><span className="sr-only">{ui.label}: </span>{a.title}</p>
              <p className="text-xs text-stone-600">{a.detail}</p>
            </div>
            {onSelect
              ? <button type="button" onClick={() => onSelect(a.target)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-control px-2 text-sm font-medium text-ink underline-offset-2 hover:underline">
                  Ver<ArrowRight className="size-4" aria-hidden /></button>
              : <Link to={to} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-control px-2 text-sm font-medium text-ink underline-offset-2 hover:underline">
                  {a.target === 'orders' ? 'Pedidos' : 'Cardápio'}<ArrowRight className="size-4" aria-hidden /></Link>}
          </li>
        )
      })}
      {limit && alerts.length > limit && <li className="text-xs text-stone-500">+{alerts.length - limit} {alerts.length - limit === 1 ? 'outro alerta' : 'outros alertas'}</li>}
    </ul>
  )
}

export function AllClear({ children = 'Nenhum pedido atrasado e nenhum problema no cardápio agora.' }: { children?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-control border border-success-200 bg-success-50 p-3" data-testid="radar-all-clear">
      <CircleCheck className="size-5 shrink-0 text-success-700" aria-hidden />
      <p className="text-sm text-success-700"><span className="font-semibold">Tudo em ordem.</span> {children}</p>
    </div>
  )
}

/** Cartão de indicador com tom pela situação (sem dado = cinza, nunca um zero inventado). */
export function Indicator({ label, value, hint, tone = 'neutral', testId }: { label: string; value: string | number | null; hint?: string
  tone?: 'neutral' | 'good' | Level; testId?: string }) {
  const ring = tone === 'critical' ? 'border-danger-200' : tone === 'warning' ? 'border-warning-200' : tone === 'good' ? 'border-success-200' : 'border-line'
  const dot = tone === 'critical' ? 'bg-danger-600' : tone === 'warning' ? 'bg-warning-600' : tone === 'good' ? 'bg-success-600' : 'bg-stone-300'
  return (
    <div className={cn('rounded-card border bg-white p-4', ring)} data-testid={testId}>
      <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-stone-500"><span className={cn('size-2 rounded-full', dot)} aria-hidden />{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold text-ink">{value ?? '—'}</p>
      {hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}
    </div>
  )
}
