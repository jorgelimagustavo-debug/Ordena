import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { fetchPublicPlans, type PublicPlan } from '@/lib/plans'
import { errorMessage } from '@/lib/errors'
import { isValidBrWhatsapp } from '@/lib/whatsapp'
import { money, phoneMask, slugify } from '@/lib/format'
import { Button, cn, Field, Input } from '@/components/ui'
import { Logo } from '@/components/Logo'

export default function Onboarding() {
  const nav = useNavigate()
  const { refresh, session } = useAuth()
  const [params] = useSearchParams()
  const [plans, setPlans] = useState<PublicPlan[]>([])
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [available, setAvailable] = useState<boolean | null>(null)
  const [whatsapp, setWhatsapp] = useState('')
  const [plan, setPlan] = useState(params.get('plano') ?? '')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => { fetchPublicPlans().then((p) => { setPlans(p); if (!plan && p[0]) setPlan(p[0].code) }) }, [plan])
  useEffect(() => { if (!slugTouched) setSlug(slugify(name)) }, [name, slugTouched])
  useEffect(() => {
    if (slug.length < 3) { setAvailable(null); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('check_slug_available', { p_slug: slug })
      setAvailable(Boolean(data))
    }, 300)
    return () => clearTimeout(t)
  }, [slug])

  async function submit(e: FormEvent) {
    e.preventDefault(); setError('')
    if (!isValidBrWhatsapp(whatsapp)) return setError('WhatsApp inválido: informe DDD + número, ex.: (11) 91234-5678')
    setLoading(true)
    const fullName = session?.user.user_metadata?.full_name
    if (fullName && session) await supabase.from('profiles').upsert({ id: session.user.id, full_name: fullName })
    const { error } = await supabase.rpc('create_tenant', { p_name: name, p_slug: slug, p_whatsapp: whatsapp, p_plan_code: plan || null })
    setLoading(false)
    if (error) return setError(errorMessage(error))
    await refresh()
    nav(`/app/${slug}`)
  }

  return (
    <div className="mx-auto max-w-2xl p-5 py-10">
      <Link to="/" className="inline-flex"><Logo /></Link>
      <h1 className="mt-6 text-2xl font-semibold">Cadastre seu estabelecimento</h1>
      <p className="mt-1 text-stone-600">Você começa no período de teste do plano escolhido. Nenhuma cobrança é feita agora.</p>
      <form onSubmit={submit} className="mt-6 space-y-5 rounded-2xl border border-stone-200 bg-white p-6">
        <Field label="Nome do estabelecimento"><Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Endereço da sua loja" hint={`${location.host}/${slug || 'sua-loja'}`}
          error={available === false ? 'Endereço indisponível. Escolha outro.' : undefined}>
          <Input required value={slug} pattern="[a-z0-9][a-z0-9-]{1,46}[a-z0-9]"
            onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)) }} />
        </Field>
        <Field label="WhatsApp que receberá os pedidos" hint="Com DDD">
          <Input required inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(phoneMask(e.target.value))} placeholder="(41) 99999-0000" />
        </Field>
        <fieldset>
          <legend className="text-sm font-medium text-stone-700">Plano do período de teste</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {plans.map((p) => (
              <button type="button" key={p.code} onClick={() => setPlan(p.code)} aria-pressed={plan === p.code}
                className={cn('rounded-xl border p-3 text-left', plan === p.code ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200')}>
                <p className="font-semibold">{p.name}</p>
                <p className="tabular text-sm text-stone-600">{money(p.version.price_monthly)}/mês</p>
                {p.version.trial_days > 0 && <p className="text-xs text-emerald-700">{p.version.trial_days} dias grátis</p>}
              </button>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <Button type="submit" loading={loading} disabled={available === false} className="w-full">Criar estabelecimento</Button>
      </form>
    </div>
  )
}
