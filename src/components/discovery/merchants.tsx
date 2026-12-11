import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ClipboardList, LogIn, MessageCircle, Minus, RefreshCw, Store, Users } from 'lucide-react'
import { fetchPublicPlans, monthlyPrice, unlimitedLabel, yearlyPrice, type PublicPlan } from '@/lib/plans'
import { supabase } from '@/lib/supabase'
import { money } from '@/lib/format'
import { useAuth } from '@/lib/auth'
import { cn } from '@/components/ui'
import { ComandaEdge, Eyebrow, NightButton, NightLink, nightButtonClass } from './night'

/*
 * Seção "Para lojistas" da página inicial (antes em /para-lojistas, página clara). Mesmos textos, benefícios e
 * planos, agora no tema noturno. Planos e recursos vêm do servidor (fetchPublicPlans e feature_catalog),
 * os mesmos da página de vendas e do cadastro: nada de preço ou recurso escrito à mão.
 */

interface Feature { key: string; kind: string; name: string; sort_order: number }
type PlansLoad = { state: 'loading' } | { state: 'error' } | { state: 'ready'; plans: PublicPlan[]; features: Feature[] }

const BENEFITS = [
  { icon: Store, t: 'Loja própria', d: 'Link personalizado, sua identidade visual, categorias, adicionais e combos.' },
  { icon: MessageCircle, t: 'Pedido no WhatsApp', d: 'O pedido é registrado no sistema antes de abrir a conversa.' },
  { icon: ClipboardList, t: 'Painel em tempo real', d: 'Pedidos, cozinha e entregas atualizando ao vivo.' },
  { icon: Users, t: 'Equipe com permissões', d: 'Gerente, atendente, cozinha e entregador com acessos separados.' },
]

function usePlans() {
  const [load, setLoad] = useState<PlansLoad>({ state: 'loading' })
  const reload = useCallback(() => {
    setLoad({ state: 'loading' })
    Promise.all([
      fetchPublicPlans(),
      supabase.from('feature_catalog').select('key, kind, name, sort_order').eq('is_active', true).order('sort_order')
        .then(({ data, error }) => { if (error) throw error; return (data ?? []) as Feature[] }),
    ]).then(([plans, features]) => setLoad({ state: 'ready', plans, features }), () => setLoad({ state: 'error' }))
  }, [])
  useEffect(() => { reload() }, [reload])
  return { load, reload }
}

function Plans() {
  const { load, reload } = usePlans()
  const [yearly, setYearly] = useState(false)

  if (load.state === 'loading') return (
    <div role="status" aria-label="Carregando planos" className="mt-8 grid gap-4 md:grid-cols-3">
      {[0, 1, 2].map((i) => <div key={i} className="h-80 animate-pulse rounded-sheet border border-night-line bg-night-800 motion-reduce:animate-none" />)}
    </div>
  )
  if (load.state === 'error') return (
    <div className="mt-8 flex flex-col items-center gap-4 rounded-sheet border border-night-line bg-night-800 px-6 py-10 text-center">
      <p className="text-lg font-extrabold">Não foi possível carregar os planos</p>
      <NightButton variant="secondary" onClick={reload}><RefreshCw className="size-4" aria-hidden />Tentar de novo</NightButton>
    </div>
  )
  const { plans, features } = load
  if (!plans.length) return null
  const limits = features.filter((f) => f.kind === 'limit')
  const extras = features.filter((f) => f.kind === 'feature')

  return (<>
    <div role="radiogroup" aria-label="Periodicidade" className="mt-6 inline-flex rounded-full border border-night-line-strong bg-night-900 p-1 text-sm">
      {[false, true].map((y) => (
        <button key={String(y)} type="button" role="radio" aria-checked={yearly === y} onClick={() => setYearly(y)}
          className={cn('min-h-11 min-w-24 rounded-full px-4 font-bold transition-colors', yearly === y ? 'bg-night-text text-night-950' : 'text-night-soft hover:text-night-text')}>
          {y ? 'Anual' : 'Mensal'}
        </button>
      ))}
    </div>

    <ul className="mt-6 grid gap-4 md:grid-cols-3">
      {plans.map((p) => {
        const price = yearly ? yearlyPrice(p.version) / 12 : monthlyPrice(p.version)
        const ent = Object.fromEntries(p.entitlements.map((e) => [e.feature_key, e]))
        return (
          <li key={p.id} className={cn('flex min-w-0 flex-col rounded-sheet border bg-night-800 p-6',
            p.highlight ? 'border-brand-600 shadow-glow' : 'border-night-line')}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-lg font-extrabold">{p.name}</h4>
              {p.highlight && <span className="rounded-full bg-brand-600/20 px-2.5 py-0.5 text-xs font-bold text-brand-400">{p.highlight}</span>}
            </div>
            {p.description && <p className="mt-2 min-h-10 text-sm text-night-soft">{p.description}</p>}
            <p className="tabular mt-4 text-3xl font-extrabold">{money(price)}<span className="text-sm font-semibold text-night-muted">/mês</span></p>
            {yearly && <p className="text-xs text-night-muted">{money(yearlyPrice(p.version))} cobrados por ano</p>}
            {p.version.trial_days > 0 && <p className="mt-1 text-sm font-bold text-success-400">{p.version.trial_days} dias de teste grátis</p>}
            <ul className="mt-5 flex-1 space-y-2 text-sm text-night-soft">
              {limits.map((f) => {
                const e = ent[f.key]
                return <li key={f.key} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success-400" aria-hidden />
                  {e?.enabled ? (e.limit_value === null ? unlimitedLabel(f.name) : `Até ${e.limit_value} ${f.name.toLowerCase()}`) : `Sem ${f.name.toLowerCase()}`}</li>
              })}
            </ul>
            <Link to={`/cadastro?plano=${p.code}`} className={nightButtonClass(p.highlight ? 'cta' : 'secondary', cn('mt-6 w-full', p.highlight ? '' : 'min-h-12 text-base'))}>
              Começar com {p.name}
            </Link>
          </li>
        )
      })}
    </ul>

    {extras.length > 0 && (
      <div className="mt-8 overflow-x-auto rounded-sheet border border-night-line bg-night-900">
        <table className="w-full min-w-[32rem] text-sm">
          <caption className="sr-only">Comparativo de recursos por plano</caption>
          <thead><tr className="border-b border-night-line">
            <th scope="col" className="px-4 py-3 text-left font-semibold text-night-muted">Recurso</th>
            {plans.map((p) => <th key={p.id} scope="col" className="px-4 py-3 text-center font-extrabold">{p.name}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-night-line/70">
            {extras.map((f) => (
              <tr key={f.key}>
                <th scope="row" className="px-4 py-2.5 text-left font-medium text-night-soft">{f.name}</th>
                {plans.map((p) => {
                  const on = p.entitlements.find((e) => e.feature_key === f.key)?.enabled
                  return <td key={p.id} className="px-4 py-2.5 text-center">
                    {on ? <Check className="mx-auto size-4 text-success-400" aria-label="Incluído" /> : <Minus className="mx-auto size-4 text-night-muted" aria-label="Não incluído" />}
                  </td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </>)
}

/** Tudo o que o lojista precisa saber, na própria página inicial. "Conhecer o ORDENA" leva direto ao cadastro. */
export function MerchantSection() {
  const { session } = useAuth()
  return (
    <section id="para-lojistas" aria-labelledby="lojista-title" className="scroll-mt-14 bg-night-900">
      {/* a página "rasga" como uma comanda ao entrar na parte do lojista */}
      <ComandaEdge tone="night-950" />
      <div className="mx-auto max-w-6xl px-5 py-14 sm:py-20">
        <Eyebrow icon={Store}>Para restaurantes, pizzarias, lanchonetes e deliveries</Eyebrow>
        <h2 id="lojista-title" className="mt-4 max-w-3xl text-[1.75rem] font-extrabold leading-tight tracking-tight sm:text-4xl">
          Cardápio digital, pedidos e gestão do seu delivery <span className="text-brand-500">em um só lugar</span>.
        </h2>
        <p className="mt-4 max-w-2xl text-base text-night-soft sm:text-lg">
          Seu cliente monta o pedido na sua loja online e envia pelo WhatsApp. Você acompanha tudo no painel:
          cozinha, entregas, clientes e financeiro — cada funcionário com o próprio acesso.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <NightLink to="/cadastro">Conhecer o ORDENA</NightLink>
          {session
            ? <NightLink to="/app" variant="secondary">Acessar painel</NightLink>
            : <NightLink to="/entrar" variant="secondary"><LogIn className="size-4" aria-hidden />Já tenho conta</NightLink>}
        </div>

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BENEFITS.map((f) => (
            <li key={f.t} className="rounded-sheet border border-night-line bg-night-800 p-5">
              <span className="grid size-11 place-items-center rounded-card bg-night-700"><f.icon className="size-5 text-brand-500" aria-hidden /></span>
              <p className="mt-3 font-extrabold">{f.t}</p>
              <p className="mt-1 text-sm text-night-soft">{f.d}</p>
            </li>
          ))}
        </ul>

        <div id="planos" className="mt-16 scroll-mt-20">
          <h3 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Planos</h3>
          <p className="mt-1 text-night-soft">Comece com período de teste. Troque de plano quando quiser.</p>
          <Plans />
        </div>
      </div>
    </section>
  )
}
