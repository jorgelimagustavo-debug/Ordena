import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ClipboardList, MessageCircle, Minus, Store, Users } from 'lucide-react'
import { fetchPublicPlans, monthlyPrice, yearlyPrice, type PublicPlan } from '@/lib/plans'
import { supabase } from '@/lib/supabase'
import { money } from '@/lib/format'
import { useAuth } from '@/lib/auth'
import { cn, Spinner } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'

interface Feature { key: string; kind: string; name: string; sort_order: number }

export default function Landing() {
  const { session } = useAuth()
  const [plans, setPlans] = useState<PublicPlan[] | null>(null)
  const [features, setFeatures] = useState<Feature[]>([])
  const [yearly, setYearly] = useState(false)

  useEffect(() => {
    const prev = document.title
    document.title = 'ORDENA para lojistas — cardápio digital, pedidos e gestão'
    return () => { document.title = prev }
  }, [])

  useEffect(() => {
    fetchPublicPlans().then(setPlans).catch(() => setPlans([]))
    supabase.from('feature_catalog').select('key, kind, name, sort_order').eq('is_active', true).order('sort_order')
      .then(({ data }) => setFeatures((data ?? []) as Feature[]))
  }, [])

  return (
    <div className="bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link to="/" aria-label="ORDENA, página inicial" className="inline-flex min-h-11 items-center rounded-control"><Logo /></Link>
        <nav className="flex items-center gap-2 text-sm">
          <Link to="/" className="hidden px-3 py-2 text-stone-600 hover:text-ink sm:inline">Ver lojas</Link>
          <a href="#planos" className="hidden px-3 py-2 text-stone-600 hover:text-ink sm:inline">Planos</a>
          {session ? (
            <Link to="/app" className="rounded-control bg-ink px-4 py-2 font-medium text-white">Acessar painel</Link>
          ) : (
            <>
              <Link to="/entrar" className="px-3 py-2 text-stone-700">Entrar</Link>
              <Link to="/cadastro" className="rounded-control bg-ink px-4 py-2 font-medium text-white">Criar conta</Link>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-5 pb-16 pt-10 sm:pt-16">
        <p className="text-sm font-medium text-brand-600">Para restaurantes, pizzarias, lanchonetes e deliveries</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-ink sm:text-5xl">
          Cardápio digital, pedidos e gestão do seu delivery em um só lugar.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-stone-600">
          Seu cliente monta o pedido na sua loja online e envia pelo WhatsApp. Você acompanha tudo no painel:
          cozinha, entregas, clientes e financeiro — cada funcionário com o próprio acesso.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/cadastro" className="rounded-control bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700">Começar teste grátis</Link>
          <a href="#planos" className="rounded-control border border-stone-300 px-5 py-3 font-medium text-stone-800 hover:bg-stone-50">Comparar planos</a>
        </div>
        <ul className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: Store, t: 'Loja própria', d: 'Link personalizado, sua identidade visual, categorias, adicionais e combos.' },
            { icon: MessageCircle, t: 'Pedido no WhatsApp', d: 'O pedido é registrado no sistema antes de abrir a conversa.' },
            { icon: ClipboardList, t: 'Painel em tempo real', d: 'Pedidos, cozinha e entregas atualizando ao vivo.' },
            { icon: Users, t: 'Equipe com permissões', d: 'Gerente, atendente, cozinha e entregador com acessos separados.' },
          ].map((f) => (
            <li key={f.t} className="rounded-card border border-line p-5">
              <f.icon className="size-5 text-brand-600" />
              <p className="mt-3 font-semibold">{f.t}</p>
              <p className="mt-1 text-sm text-stone-600">{f.d}</p>
            </li>
          ))}
        </ul>
      </section>

      <section id="planos" className="border-t border-line bg-stone-50 py-16">
        <div className="mx-auto max-w-6xl px-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">Planos</h2>
              <p className="mt-2 text-stone-600">Comece com período de teste. Troque de plano quando quiser.</p>
            </div>
            <div role="radiogroup" aria-label="Periodicidade" className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm">
              {[false, true].map((y) => (
                <button key={String(y)} role="radio" aria-checked={yearly === y} onClick={() => setYearly(y)}
                  className={cn('rounded-md px-3 py-1.5', yearly === y ? 'bg-ink text-white' : 'text-stone-700')}>
                  {y ? 'Anual' : 'Mensal'}
                </button>
              ))}
            </div>
          </div>

          {!plans ? <Spinner /> : (
            <div className="mt-8 grid gap-5 md:grid-cols-3">
              {plans.map((p) => {
                const price = yearly ? yearlyPrice(p.version) / 12 : monthlyPrice(p.version)
                const ent = Object.fromEntries(p.entitlements.map((e) => [e.feature_key, e]))
                return (
                  <article key={p.id} className={cn('flex flex-col rounded-sheet border bg-white p-6',
                    p.highlight ? 'border-brand-500 ring-1 ring-brand-500' : 'border-line')}>
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-semibold">{p.name}</h3>
                      {p.highlight && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{p.highlight}</span>}
                    </div>
                    <p className="mt-2 min-h-12 text-sm text-stone-600">{p.description}</p>
                    <p className="tabular mt-4 text-3xl font-semibold">{money(price)}<span className="text-sm font-normal text-stone-500">/mês</span></p>
                    {yearly && <p className="text-xs text-stone-500">{money(yearlyPrice(p.version))} cobrados por ano</p>}
                    {p.version.trial_days > 0 && <p className="mt-1 text-xs font-medium text-success-700">{p.version.trial_days} dias de teste grátis</p>}
                    <ul className="mt-5 flex-1 space-y-2 text-sm">
                      {features.filter((f) => f.kind === 'limit').map((f) => {
                        const e = ent[f.key]
                        return <li key={f.key} className="flex gap-2"><Check className="size-4 text-success-600" />
                          {e?.enabled ? (e.limit_value === null ? `${f.name} ilimitados` : `Até ${e.limit_value} ${f.name.toLowerCase()}`) : `Sem ${f.name.toLowerCase()}`}</li>
                      })}
                    </ul>
                    <Link to={`/cadastro?plano=${p.code}`} className={cn('mt-6 rounded-control px-4 py-2.5 text-center text-sm font-medium',
                      p.highlight ? 'bg-brand-600 text-white hover:bg-brand-700' : 'bg-ink text-white hover:bg-stone-800')}>
                      Começar com {p.name}
                    </Link>
                  </article>
                )
              })}
            </div>
          )}

          {plans && plans.length > 0 && (
            <div className="mt-10 overflow-x-auto rounded-card border border-line bg-white">
              <table className="w-full text-sm">
                <caption className="sr-only">Comparativo de recursos por plano</caption>
                <thead><tr className="border-b border-line">
                  <th className="px-4 py-3 text-left font-medium text-stone-500">Recurso</th>
                  {plans.map((p) => <th key={p.id} className="px-4 py-3 text-center font-semibold">{p.name}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {features.filter((f) => f.kind === 'feature').map((f) => (
                    <tr key={f.key}>
                      <td className="px-4 py-2.5">{f.name}</td>
                      {plans.map((p) => {
                        const e = p.entitlements.find((x) => x.feature_key === f.key)
                        const level = e?.config?.level as string | undefined
                        return <td key={p.id} className="px-4 py-2.5 text-center">
                          {e?.enabled ? (level ? <span className="text-xs font-medium">{level === 'basic' ? 'Básica' : 'Completa'}</span>
                            : <Check className="mx-auto size-4 text-success-600" aria-label="Incluído" />)
                            : <Minus className="mx-auto size-4 text-stone-300" aria-label="Não incluído" />}
                        </td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-8 text-xs text-stone-500"><Logo size="sm" /><LegalLinks className="text-xs" /><span>© {new Date().getFullYear()} ORDENA · <a href="mailto:suporte@ordenaapp.com.br" className="underline-offset-2 hover:underline">suporte@ordenaapp.com.br</a></span></footer>
    </div>
  )
}
