import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Check, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { dateTime, FULFILLMENT, money, ORDER_STATUS } from '@/lib/format'
import { trackingSteps } from '@/lib/checkout'
import { Badge, cn, Spinner } from '@/components/ui'
import { PoweredBy } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'

interface PublicOrder { number: number; status: string; total: number; fulfillment: string; created_at: string
  tenant_name: string; tenant_slug: string; history: { status: string; at: string }[] }

// Rótulo da etapa no acompanhamento: "Concluído" diz pouco ao cliente, então nomeia o desfecho por tipo de pedido.
const stepLabel = (status: string, fulfillment: string) =>
  status === 'delivered' ? (fulfillment === 'delivery' ? 'Entregue' : 'Retirado')
    : status === 'ready' ? 'Pronto para retirada' : ORDER_STATUS[status]?.label ?? status

export default function OrderTracking() {
  const { token = '' } = useParams()
  const [o, setO] = useState<PublicOrder | null | undefined>(undefined)
  useEffect(() => {
    const load = () => supabase.rpc('get_order_public', { p_token: token }).then(({ data }) => setO((data as PublicOrder) ?? null))
    load()
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [token])
  if (o === undefined) return <Spinner />
  if (o === null) return (
    <div className="p-10 text-center">
      <p>Pedido não encontrado.</p>
      <PoweredBy className="mt-8" />
    </div>
  )
  const st = ORDER_STATUS[o.status]
  const steps = trackingSteps(o.fulfillment, o.status)
  const at = (s: string) => [...o.history].reverse().find((h) => h.status === s)?.at
  return (
    <div className="mx-auto max-w-md p-5 py-8">
      <p className="text-sm font-medium text-stone-500">{o.tenant_name}</p>
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">Pedido #{o.number}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2"><Badge tone={st?.tone}>{st?.label ?? o.status}</Badge>
        <span className="text-sm text-stone-600">{FULFILLMENT[o.fulfillment] ?? o.fulfillment}</span></div>
      <p className="tabular mt-3 text-sm text-stone-700"><span className="font-semibold">{money(o.total)}</span> · feito em {dateTime(o.created_at)}</p>

      {o.status === 'cancelled' ? (
        <p className="mt-6 flex items-start gap-2 rounded-xl bg-red-50 p-4 text-sm text-red-800">
          <XCircle className="mt-0.5 size-5 shrink-0" aria-hidden />Este pedido foi cancelado. Em caso de dúvida, fale com a loja.</p>
      ) : (
        <ol className="mt-6 space-y-0" aria-label="Andamento do pedido">
          {steps.map((s, i) => (
            <li key={s.status} className="flex gap-3" aria-current={s.state === 'current' ? 'step' : undefined}>
              <div className="flex flex-col items-center">
                <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold',
                  s.state === 'done' ? 'border-emerald-600 bg-emerald-600 text-white'
                    : s.state === 'current' ? 'border-stone-900 bg-white text-stone-900' : 'border-stone-200 bg-white text-stone-400')}>
                  {s.state === 'done' ? <Check className="size-4" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                {i < steps.length - 1 && <span className={cn('w-0.5 flex-1 min-h-5', s.state === 'done' ? 'bg-emerald-600' : 'bg-stone-200')} />}
              </div>
              <div className="pb-4">
                <p className={cn('text-sm', s.state === 'next' ? 'text-stone-500' : 'font-semibold text-stone-900')}>{stepLabel(s.status, o.fulfillment)}</p>
                {at(s.status) && <p className="text-xs text-stone-500">{dateTime(at(s.status)!)}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-xs text-stone-500">Esta página atualiza automaticamente.</p>
      <Link to={`/${o.tenant_slug}`} className="mt-6 flex min-h-11 items-center justify-center rounded-xl border border-stone-300 text-sm font-semibold text-stone-800">Voltar à loja</Link>
      <footer className="mt-12 flex flex-col items-center gap-2"><PoweredBy /><LegalLinks /></footer>
    </div>
  )
}
