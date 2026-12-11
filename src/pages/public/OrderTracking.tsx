import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Bike, Check, RefreshCw, SearchX, ShoppingBag, Utensils, WifiOff, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { dateTime, FULFILLMENT, money, ORDER_STATUS } from '@/lib/format'
import { trackingSteps } from '@/lib/checkout'
import { Alert, Badge, buttonClass, cn } from '@/components/ui'
import { Logo, PoweredBy } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'

interface PublicOrder { number: number; status: string; total: number; fulfillment: string; created_at: string
  tenant_name: string; tenant_slug: string; history: { status: string; at: string }[] }

// Rótulo da etapa no acompanhamento: "Concluído" diz pouco ao cliente, então nomeia o desfecho por tipo de pedido.
const stepLabel = (status: string, fulfillment: string) =>
  status === 'delivered' ? (fulfillment === 'delivery' ? 'Entregue' : 'Retirado')
    : status === 'ready' ? 'Pronto para retirada' : ORDER_STATUS[status]?.label ?? status

const FULFILLMENT_ICON: Record<string, typeof Bike> = { delivery: Bike, pickup: ShoppingBag, dine_in: Utensils }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const POLL_MS = 20000

/** Tela simples, sem o painel: logo, conteúdo e rodapé. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-paper">
      <main className="mx-auto max-w-md px-5 pb-10 pt-8">
        {children}
        <footer className="mt-12 flex flex-col items-center gap-2"><PoweredBy /><LegalLinks /></footer>
      </main>
    </div>
  )
}

function Skeleton() {
  const bar = 'rounded-full bg-stone-200'
  return (
    <Shell>
      <div role="status" aria-live="polite" className="animate-pulse motion-reduce:animate-none">
        <span className="sr-only">Carregando o seu pedido…</span>
        <div className={cn(bar, 'h-3 w-28')} /><div className={cn(bar, 'mt-3 h-7 w-44')} /><div className={cn(bar, 'mt-3 h-5 w-36')} />
        <div className="mt-6 space-y-3 rounded-sheet border border-line bg-white p-5">
          {[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3"><div className="size-7 rounded-full bg-stone-200" /><div className={cn(bar, 'h-4 w-40')} /></div>)}
        </div>
      </div>
    </Shell>
  )
}

/**
 * Acompanhamento público do pedido (link do cliente). Atualiza sozinho a cada 20 s.
 * Uma falha de rede NUNCA vira "pedido não encontrado": a primeira carga mostra o erro com "Tentar de novo"
 * e, depois de carregado, o último estado continua na tela com um aviso discreto até a conexão voltar.
 */
export default function OrderTracking() {
  const { token = '' } = useParams()
  const [o, setO] = useState<PublicOrder | null | undefined>(undefined) // undefined = carregando, null = não existe
  const [failed, setFailed] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    if (!UUID.test(token)) { setO(null); return }
    setChecking(true)
    const { data, error } = await supabase.rpc('get_order_public', { p_token: token })
    if (!alive.current) return
    setChecking(false)
    if (error) { setFailed(true); return }
    setFailed(false); setCheckedAt(new Date()); setO((data as PublicOrder) ?? null)
  }, [token])

  useEffect(() => {
    alive.current = true
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive.current = false; clearInterval(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [load])

  if (o === undefined && !failed) return <Skeleton />
  if (o === undefined) return (
    <Shell>
      <Logo className="mb-8" />
      <div className="rounded-sheet border border-line bg-white p-6 text-center shadow-e1">
        <span aria-hidden className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-warning-50 text-warning-800"><WifiOff className="size-6" /></span>
        <h1 className="text-lg font-bold text-ink">Não foi possível abrir o pedido</h1>
        <p className="mt-1 text-sm text-stone-600">Verifique a sua conexão e tente de novo. O seu pedido continua registrado na loja.</p>
        <button type="button" onClick={() => void load()} disabled={checking} className={buttonClass('primary', 'mt-5 min-h-11 w-full')}>
          <RefreshCw className={cn('size-4', checking && 'animate-spin')} aria-hidden />Tentar de novo
        </button>
      </div>
    </Shell>
  )
  if (o === null) return (
    <Shell>
      <Logo className="mb-8" />
      <div className="rounded-sheet border border-line bg-white p-6 text-center shadow-e1">
        <span aria-hidden className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-stone-100 text-stone-500"><SearchX className="size-6" /></span>
        <h1 className="text-lg font-bold text-ink">Pedido não encontrado</h1>
        <p className="mt-1 text-sm text-stone-600">Confira se o link está completo, do jeito que a loja enviou. Em caso de dúvida, fale com o estabelecimento.</p>
      </div>
    </Shell>
  )

  const st = ORDER_STATUS[o.status]
  const steps = trackingSteps(o.fulfillment, o.status)
  const at = (s: string) => [...o.history].reverse().find((h) => h.status === s)?.at
  const FIcon = FULFILLMENT_ICON[o.fulfillment] ?? ShoppingBag
  const finished = o.status === 'delivered' || o.status === 'cancelled'
  return (
    <Shell>
      <p className="text-sm font-medium text-stone-500">{o.tenant_name}</p>
      <h1 className="tabular text-2xl font-bold tracking-tight text-ink">Pedido #{o.number}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Badge tone={st?.tone}>{st?.label ?? o.status}</Badge>
        <span className="flex items-center gap-1.5 text-sm text-stone-600"><FIcon className="size-4" aria-hidden />{FULFILLMENT[o.fulfillment] ?? o.fulfillment}</span>
      </div>
      <p className="tabular mt-3 text-sm text-stone-700"><span className="font-semibold text-ink">{money(o.total)}</span> · feito em {dateTime(o.created_at)}</p>

      {failed && (
        <Alert tone="warning" className="mt-5">Sem conexão no momento. Mostrando a última atualização; tentamos de novo sozinhos.</Alert>
      )}

      {o.status === 'cancelled' ? (
        <div className="mt-6 flex items-start gap-3 rounded-card border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">
          <XCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>Este pedido foi cancelado. Em caso de dúvida, fale com a loja.</p>
        </div>
      ) : (
        <ol className="mt-6 rounded-sheet border border-line bg-white p-5 shadow-e1" aria-label="Andamento do pedido">
          {steps.map((s, i) => (
            <li key={s.status} className="flex gap-3" aria-current={s.state === 'current' ? 'step' : undefined}>
              <div className="flex flex-col items-center">
                <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold',
                  s.state === 'done' ? 'border-success-600 bg-success-600 text-white'
                    : s.state === 'current' ? 'border-brand-600 bg-white text-brand-700' : 'border-line bg-white text-stone-400')}>
                  {s.state === 'done' ? <Check className="size-4" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                {i < steps.length - 1 && <span className={cn('min-h-5 w-0.5 flex-1', s.state === 'done' ? 'bg-success-600' : 'bg-line')} />}
              </div>
              <div className={cn(i < steps.length - 1 && 'pb-4')}>
                <p className={cn('text-sm', s.state === 'next' ? 'text-stone-500' : 'font-semibold text-ink')}>{stepLabel(s.status, o.fulfillment)}</p>
                {at(s.status) && <p className="tabular text-xs text-stone-500">{dateTime(at(s.status)!)}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {!finished && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-stone-500" aria-live="polite">
          <RefreshCw className={cn('size-3.5', checking && 'animate-spin motion-reduce:animate-none')} aria-hidden />
          Esta página atualiza automaticamente{checkedAt ? ` · conferido às ${checkedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}.
        </p>
      )}
      <Link to={`/${o.tenant_slug}`} className={buttonClass('secondary', 'mt-6 min-h-11 w-full')}>Voltar à loja</Link>
    </Shell>
  )
}
