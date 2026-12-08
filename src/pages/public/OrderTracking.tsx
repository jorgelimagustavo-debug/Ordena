import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { dateTime, money, ORDER_STATUS } from '@/lib/format'
import { Badge, Spinner } from '@/components/ui'
import { PoweredBy } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'

interface PublicOrder { number: number; status: string; total: number; fulfillment: string; created_at: string
  tenant_name: string; tenant_slug: string; history: { status: string; at: string }[] }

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
  return (
    <div className="mx-auto max-w-md p-5 py-10">
      <p className="text-sm text-stone-500">{o.tenant_name}</p>
      <h1 className="text-2xl font-semibold">Pedido #{o.number}</h1>
      <div className="mt-2"><Badge tone={st?.tone}>{st?.label ?? o.status}</Badge></div>
      <p className="tabular mt-3 text-sm">Total {money(o.total)} · {dateTime(o.created_at)}</p>
      <ol className="mt-6 space-y-3 border-l-2 border-stone-200 pl-4">
        {o.history.map((h, i) => (
          <li key={i} className="text-sm"><span className="font-medium">{ORDER_STATUS[h.status]?.label ?? h.status}</span>
            <span className="block text-xs text-stone-500">{dateTime(h.at)}</span></li>
        ))}
      </ol>
      <p className="mt-6 text-xs text-stone-500">Esta página atualiza automaticamente.</p>
      <Link to={`/${o.tenant_slug}`} className="mt-6 inline-block text-sm underline">Voltar à loja</Link>
      <footer className="mt-12 flex flex-col items-center gap-2"><PoweredBy /><LegalLinks /></footer>
    </div>
  )
}
