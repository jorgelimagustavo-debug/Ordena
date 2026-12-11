import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, MessageCircle, RefreshCw, Search, ShoppingBag, Store, Utensils, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { categoriesOf, matchesStore, sortStores, type PublicStore } from '@/lib/discovery'
import { cn } from '@/components/ui'
import { Logo, LogoMark } from '@/components/Logo'
import {
  BenefitStrip, CategoryTile, ComandaEdge, Eyebrow, NightButton, NightLink, SectionHeader, Steps, StoreCard, nightButtonClass,
} from '@/components/discovery/night'

/*
 * Página inicial pública (Fase H.3): descoberta das lojas do ORDENA, no tema noturno.
 * Dados: só public.list_public_stores() (lojas ativas, publicadas, com cardápio digital e não de teste).
 * Imagens: só capas e logotipos reais das lojas, ou a comanda da marca. Nada de nota, distância ou foto ilustrativa.
 */

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; stores: PublicStore[] }

const BENEFITS = [
  { icon: Utensils, title: 'Cardápio com preços atualizados pela própria loja' },
  { icon: ShoppingBag, title: 'Peça sem criar conta nem baixar aplicativo' },
  { icon: ClipboardList, title: 'Acompanhe o andamento pelo link do pedido' },
]

const STEPS = [
  { icon: Store, title: 'Escolha a loja', text: 'Veja quem está aberto agora, o tempo estimado e se tem entrega ou retirada.' },
  { icon: ShoppingBag, title: 'Monte o pedido', text: 'Escolha no cardápio, ajuste os detalhes e confira o total antes de enviar.' },
  { icon: MessageCircle, title: 'Envie e acompanhe', text: 'O pedido chega direto à loja e você acompanha cada etapa pelo link.' },
]

/** Fundo escuro também na área de rolagem elástica do iPhone e na barra do navegador. */
function useNightChrome(title: string) {
  useEffect(() => {
    const prevTitle = document.title
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const prevTheme = meta?.content
    document.title = title
    document.documentElement.style.backgroundColor = '#0c0a09'
    meta?.setAttribute('content', '#0c0a09')
    return () => {
      document.title = prevTitle
      document.documentElement.style.backgroundColor = ''
      if (meta && prevTheme) meta.setAttribute('content', prevTheme)
    }
  }, [title])
}

export function NightHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-night-line/70 bg-night-950/90 backdrop-blur supports-[backdrop-filter]:bg-night-950/75">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-2.5">
        <Link to="/" aria-label="ORDENA, página inicial" className="-ml-1 inline-flex min-h-11 items-center rounded-control px-1"><Logo tone="dark" size="sm" /></Link>
        <nav aria-label="Principal" className="flex items-center gap-1">
          <Link to="/para-lojistas" className={nightButtonClass('secondary', 'px-4')}>
            <Store className="size-4 text-brand-400" aria-hidden />Para lojistas
          </Link>
        </nav>
      </div>
    </header>
  )
}

export function NightFooter() {
  return (
    <footer className="border-t border-night-line bg-night-900">
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-10 sm:grid-cols-[1fr_auto] sm:items-start">
        <div>
          <Link to="/" aria-label="ORDENA, página inicial" className="-ml-1 inline-flex min-h-11 items-center rounded-control px-1"><Logo tone="dark" size="sm" /></Link>
          <p className="mt-2 max-w-sm text-sm text-night-muted">Cardápio digital, pedidos e gestão para restaurantes e deliveries.</p>
        </div>
        <nav aria-label="Rodapé" className="grid grid-cols-2 gap-x-6 text-sm sm:flex sm:flex-wrap sm:gap-x-2">
          <Link to="/para-lojistas" className="inline-flex min-h-11 items-center font-bold text-brand-400 hover:text-brand-500 sm:px-2">Para lojistas</Link>
          <Link to="/entrar" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Entrar no painel</Link>
          <Link to="/termos" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Termos de uso</Link>
          <Link to="/privacidade" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Privacidade</Link>
        </nav>
      </div>
      <p className="mx-auto max-w-6xl px-5 pb-8 text-xs text-night-muted">
        © {new Date().getFullYear()} ORDENA® · <a href="mailto:suporte@ordenaapp.com.br" className="inline-flex min-h-11 items-center underline-offset-2 hover:underline">suporte@ordenaapp.com.br</a>
      </p>
    </footer>
  )
}

/** Composição gráfica da marca: a comanda do logotipo, em grande, como um pedido saindo. Decorativa. */
function HeroComanda() {
  return (
    <div aria-hidden className="relative mx-auto w-56 sm:w-64 lg:w-72">
      <div className="absolute -inset-10 rounded-full bg-brand-600/20 blur-3xl" />
      <div className="relative rotate-3 rounded-t-sheet bg-night-800 px-6 pb-4 pt-6 shadow-glow ring-1 ring-night-line">
        <div className="flex items-center gap-2">
          <LogoMark tone="dark" className="h-7" />
          <span className="text-xs font-bold uppercase tracking-[0.18em] text-night-muted">Pedido</span>
        </div>
        <div className="mt-5 space-y-3">
          <div className="h-3 w-3/5 rounded-full bg-night-soft/80" />
          <div className="h-3 w-11/12 rounded-full bg-night-soft/50" />
          <div className="h-3 w-4/5 rounded-full bg-night-soft/50" />
          <div className="h-3 w-2/5 rounded-full bg-brand-600" />
        </div>
        <div className="mt-6 flex items-center justify-between border-t border-dashed border-night-line pt-3">
          <span className="h-2.5 w-14 rounded-full bg-night-muted/60" />
          <span className="h-4 w-20 rounded-full bg-brand-400/90" />
        </div>
      </div>
      <ComandaEdge tone="night-800" className="relative rotate-3" />
    </div>
  )
}

function StoresSkeleton() {
  return (
    <div role="status" aria-label="Carregando lojas" className="grid gap-3 sm:grid-cols-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4 rounded-sheet border border-night-line bg-night-800 p-4">
          <span className="size-16 shrink-0 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
          <span className="flex-1 space-y-2">
            <span className="block h-4 w-2/3 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
            <span className="block h-3 w-1/2 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
          </span>
        </div>
      ))}
    </div>
  )
}

function Notice({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-sheet border border-night-line bg-night-800">
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <LogoMark tone="dark" className="h-10" />
        <p className="mt-4 text-lg font-extrabold text-night-text">{title}</p>
        {children && <p className="mt-1 max-w-md text-sm text-night-soft">{children}</p>}
        {action && <div className="mt-5">{action}</div>}
      </div>
      <ComandaEdge tone="night-950" />
    </div>
  )
}

export default function Home() {
  useNightChrome('ORDENA — Peça direto das lojas')
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [segment, setSegment] = useState<string>('todas')
  const [term, setTerm] = useState('')

  const fetchStores = useCallback(() => {
    setLoad({ state: 'loading' })
    supabase.rpc('list_public_stores').then(({ data, error }) => {
      if (error) setLoad({ state: 'error' })
      else setLoad({ state: 'ready', stores: sortStores((data ?? []) as PublicStore[]) })
    }, () => setLoad({ state: 'error' }))
  }, [])
  useEffect(() => { fetchStores() }, [fetchStores])

  const stores = load.state === 'ready' ? load.stores : []
  const categories = useMemo(() => categoriesOf(stores), [stores])
  const shown = useMemo(() => stores.filter((s) => (segment === 'todas' || (s.segment ?? 'outro') === segment) && matchesStore(s, term)),
    [stores, segment, term])
  const filtering = segment !== 'todas' || term.trim() !== ''
  const openCount = stores.filter((s) => s.is_open).length

  return (
    <div className="min-h-dvh bg-night-950 text-night-text">
      <a href="#lojas" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-night-800 focus:px-4 focus:py-3 focus:text-night-text">Ir para as lojas</a>
      <NightHeader />

      <main>
        {/* Hero */}
        <section aria-labelledby="hero-title" className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(60%_60%_at_75%_10%,rgb(234_88_12/0.22),transparent_70%)]" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pb-10 pt-10 sm:pt-14 lg:grid-cols-[1.15fr_1fr] lg:pb-16 lg:pt-20">
            <div>
              <Eyebrow icon={Utensils}>Cardápio digital das lojas</Eyebrow>
              <h1 id="hero-title" className="mt-4 text-[2.25rem] font-extrabold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.5rem]">
                Peça <span className="text-brand-500">direto</span> das lojas que você gosta
              </h1>
              <p className="mt-4 max-w-xl text-base text-night-soft sm:text-lg">
                Lojas que usam o ORDENA® publicam aqui o próprio cardápio. Escolha, monte o pedido e envie para a loja, sem criar conta.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <a href="#lojas" className={nightButtonClass('cta')}>Ver lojas</a>
                <NightLink to="/para-lojistas" variant="ghost">Tenho uma loja</NightLink>
              </div>
            </div>
            <div className="hidden sm:block"><HeroComanda /></div>
          </div>
          <div className="mx-auto max-w-6xl px-5"><BenefitStrip items={BENEFITS} /></div>
        </section>

        {/* Lojas */}
        <section aria-labelledby="lojas-title" id="lojas" className="mx-auto max-w-6xl scroll-mt-20 px-5 pt-12 sm:pt-16">
          <SectionHeader id="lojas-title" title="Lojas no ORDENA" />
          {load.state === 'ready' && stores.length > 0 && (
            <p className="mt-1 text-sm text-night-muted" aria-live="polite">
              {stores.length} {stores.length === 1 ? 'loja' : 'lojas'} · {openCount} {openCount === 1 ? 'aberta' : 'abertas'} agora
            </p>
          )}

          <div className="mt-5">
            {load.state === 'loading' && <StoresSkeleton />}

            {load.state === 'error' && (
              <Notice title="Não foi possível carregar as lojas" action={
                <NightButton variant="secondary" onClick={fetchStores}><RefreshCw className="size-4" aria-hidden />Tentar de novo</NightButton>
              }>Verifique sua conexão e tente de novo.</Notice>
            )}

            {load.state === 'ready' && stores.length === 0 && (
              <Notice title="As primeiras lojas estão chegando" action={
                <NightLink to="/para-lojistas" variant="secondary"><Store className="size-4 text-brand-400" aria-hidden />Quero minha loja aqui</NightLink>
              }>Assim que uma loja publicar o cardápio no ORDENA, ela aparece nesta lista.</Notice>
            )}

            {load.state === 'ready' && stores.length > 0 && (
              <>
                {categories.length > 1 && (
                  <div role="group" aria-label="Filtrar por categoria" className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:none]">
                    <CategoryTile segment="todas" label="Todas" count={stores.length} selected={segment === 'todas'} onClick={() => setSegment('todas')} />
                    {categories.map((c) => (
                      <CategoryTile key={c.segment} segment={c.segment} label={c.label} count={c.count} selected={segment === c.segment}
                        onClick={() => setSegment(segment === c.segment ? 'todas' : c.segment)} />
                    ))}
                  </div>
                )}

                {stores.length > 1 && (
                  <label className="relative mt-4 block">
                    <span className="sr-only">Buscar loja por nome, tipo, bairro ou cidade</span>
                    <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-night-muted" aria-hidden />
                    <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar loja, tipo ou bairro"
                      className="min-h-12 w-full rounded-full border border-night-line bg-night-800 pl-12 pr-4 text-base text-night-text placeholder:text-night-muted focus:border-brand-600 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600" />
                  </label>
                )}

                {filtering && (
                  <p className="mt-3 text-sm text-night-muted" aria-live="polite">
                    {shown.length === 0 ? 'Nenhuma loja encontrada' : `${shown.length} ${shown.length === 1 ? 'loja encontrada' : 'lojas encontradas'}`}
                  </p>
                )}

                {shown.length === 0 ? (
                  <div className="mt-4">
                    <Notice title="Nenhuma loja com esse filtro" action={
                      <NightButton variant="secondary" onClick={() => { setSegment('todas'); setTerm('') }}><X className="size-4" aria-hidden />Limpar filtros</NightButton>
                    }>Tente outra categoria ou outra palavra.</Notice>
                  </div>
                ) : (
                  <ul className={cn('mt-4 grid gap-3', stores.length > 1 && 'sm:grid-cols-2')}>
                    {shown.map((s) => <li key={s.slug} className="min-w-0"><StoreCard store={s} featured={stores.length === 1} /></li>)}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>

        {/* Como funciona */}
        <section aria-labelledby="como-title" className="mx-auto max-w-6xl px-5 py-14 sm:py-20">
          <SectionHeader id="como-title" title="Como funciona" />
          <div className="mt-6"><Steps steps={STEPS} /></div>
        </section>

        {/* Para lojistas */}
        <section aria-labelledby="lojista-title" className="mx-auto max-w-6xl px-5 pb-14 sm:pb-20">
          <div className="overflow-hidden rounded-sheet border border-night-line bg-night-800">
            <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
              <div>
                <h2 id="lojista-title" className="text-xl font-extrabold tracking-tight sm:text-2xl">Tem um restaurante, pizzaria ou lanchonete?</h2>
                <p className="mt-1 max-w-xl text-sm text-night-soft sm:text-base">Cardápio digital, pedidos, entregas e gestão em um só lugar, com teste grátis.</p>
              </div>
              <NightLink to="/para-lojistas" className="shrink-0">Conhecer o ORDENA</NightLink>
            </div>
            <ComandaEdge tone="night-950" />
          </div>
        </section>
      </main>

      <NightFooter />
    </div>
  )
}
