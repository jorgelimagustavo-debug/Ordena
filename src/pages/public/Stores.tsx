import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bike, ChevronDown, Clock, MapPin, RefreshCw, Search, Store, X } from 'lucide-react'
import { categoriesOf, citiesOf, filterStores, parseSegment, type PublicStore } from '@/lib/discovery'
import { cn } from '@/components/ui'
import { CategoryTile, Eyebrow, NightButton, NightLink, StoreCard } from '@/components/discovery/night'
import { NightFooter, NightHeader, Notice, StoresSkeleton, useNightChrome, usePublicStores } from '@/components/discovery/shell'

/*
 * Categorias e lojas (/lojas, Fase H.4), no tema noturno.
 * Dados: só public.list_public_stores(). Categorias, cidades e contagens saem das lojas reais; nada de nota,
 * avaliação ou distância. Os filtros ficam na URL (?categoria=&cidade=&q=&aberto=1&entrega=1&retirada=1),
 * para o link poder ser compartilhado.
 */

type Quick = 'aberto' | 'entrega' | 'retirada'
const QUICK: { key: Quick; label: string; icon: typeof Clock }[] = [
  { key: 'aberto', label: 'Abertas agora', icon: Clock },
  { key: 'entrega', label: 'Entrega', icon: Bike },
  { key: 'retirada', label: 'Retirada', icon: Store },
]

function QuickChip({ label, icon: Icon, count, pressed, onClick }:
  { label: string; icon: typeof Clock; count: number; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-bold transition duration-150',
        pressed ? 'border-brand-600 bg-brand-600/15 text-night-text' : 'border-night-line bg-night-800 text-night-soft hover:border-night-line-strong hover:text-night-text')}>
      <Icon className={cn('size-4', pressed ? 'text-brand-400' : 'text-night-muted')} aria-hidden />
      {label}
      <span className={cn('rounded-full px-1.5 text-xs', pressed ? 'bg-brand-600/30 text-night-text' : 'bg-night-700 text-night-muted')}>{count}</span>
    </button>
  )
}

function StoreList({ stores, title, id }: { stores: PublicStore[]; title?: string; id: string }) {
  if (!stores.length) return null
  return (
    <section aria-labelledby={title ? id : undefined} className="mt-6 first:mt-0">
      {title && <h2 id={id} className="mb-3 text-sm font-bold uppercase tracking-[0.12em] text-night-muted">{title} <span className="font-semibold">({stores.length})</span></h2>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {stores.map((s) => <li key={s.slug} className="min-w-0"><StoreCard store={s} /></li>)}
      </ul>
    </section>
  )
}

export default function Stores() {
  useNightChrome('Lojas no ORDENA — cardápios e pedidos online')
  const { load, reload } = usePublicStores()
  const [params, setParams] = useSearchParams()

  const stores = useMemo(() => (load.state === 'ready' ? load.stores : []), [load])
  const categories = useMemo(() => categoriesOf(stores), [stores])
  const cities = useMemo(() => citiesOf(stores), [stores])

  // Filtro só vale se existir nas lojas reais (link antigo com cidade ou categoria que sumiu não esconde tudo).
  const segment = parseSegment(params.get('categoria'))
  const activeSegment = segment && categories.some((c) => c.segment === segment) ? segment : null
  const cityParam = params.get('cidade')
  const city = cityParam && cities.length > 1 && cities.includes(cityParam) ? cityParam : null
  const term = params.get('q') ?? ''
  const quick: Record<Quick, boolean> = { aberto: params.get('aberto') === '1', entrega: params.get('entrega') === '1', retirada: params.get('retirada') === '1' }

  const base = { segment: activeSegment, city, term }
  const shown = filterStores(stores, { ...base, openNow: quick.aberto, delivery: quick.entrega, pickup: quick.retirada })
  // Contagem de cada filtro rápido considerando os demais filtros já escolhidos.
  const quickCount = (k: Quick) => filterStores(stores, {
    ...base, openNow: k === 'aberto' || quick.aberto, delivery: k === 'entrega' || quick.entrega, pickup: k === 'retirada' || quick.retirada,
  }).length
  const filtering = !!activeSegment || !!city || term.trim() !== '' || quick.aberto || quick.entrega || quick.retirada
  const open = shown.filter((s) => s.is_open)
  const closed = shown.filter((s) => !s.is_open)
  const openTotal = stores.filter((s) => s.is_open).length

  const set = (key: string, value: string | null) => setParams((p) => {
    const n = new URLSearchParams(p)
    if (value) n.set(key, value); else n.delete(key)
    return n
  }, { replace: true })
  const clear = () => setParams(new URLSearchParams(), { replace: true })

  return (
    <div className="min-h-dvh bg-night-950 text-night-text">
      <a href="#resultados" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-night-800 focus:px-4 focus:py-3 focus:text-night-text">Ir para a lista de lojas</a>
      <NightHeader />

      <main className="relative">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(55%_70%_at_85%_0%,rgb(234_88_12/0.16),transparent_70%)]" />
        <div className="relative mx-auto max-w-6xl px-5 pb-16 pt-8 sm:pt-12">
          <Eyebrow icon={MapPin}>Categorias e lojas</Eyebrow>
          <h1 className="mt-3 text-[2rem] font-extrabold leading-tight tracking-tight sm:text-[2.75rem]">Lojas no <span className="text-brand-500">ORDENA</span></h1>
          {load.state === 'ready' && stores.length > 0 ? (
            <p className="mt-1 text-night-soft">
              {stores.length} {stores.length === 1 ? 'loja' : 'lojas'} · {openTotal} {openTotal === 1 ? 'aberta' : 'abertas'} agora
              {cities.length > 0 && <> · {cities.length} {cities.length === 1 ? 'cidade' : 'cidades'}</>}
            </p>
          ) : <p className="mt-1 text-night-soft">Cardápios publicados pelas próprias lojas.</p>}

          {load.state === 'ready' && stores.length > 1 && (
            <div className="mt-6 space-y-4">
              <div className={cn('grid gap-3', cities.length > 1 && 'sm:grid-cols-[1fr_16rem]')}>
                <label className="relative block">
                  <span className="sr-only">Buscar loja por nome, tipo, bairro ou cidade</span>
                  <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-night-muted" aria-hidden />
                  <input type="search" enterKeyHint="search" value={term} onChange={(e) => set('q', e.target.value || null)} placeholder="Buscar loja, tipo, bairro ou cidade"
                    className="min-h-12 w-full rounded-full border border-night-line-strong bg-night-800 pl-12 pr-4 text-base text-night-text placeholder:text-night-muted focus:border-brand-600 [&::-webkit-search-cancel-button]:appearance-none" />
                </label>
                {cities.length > 1 && (
                  <label className="relative block">
                    <span className="sr-only">Cidade</span>
                    <MapPin className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-night-muted" aria-hidden />
                    <select value={city ?? ''} onChange={(e) => set('cidade', e.target.value || null)}
                      className="min-h-12 w-full appearance-none rounded-full border border-night-line-strong bg-night-800 pl-12 pr-10 text-base text-night-text focus:border-brand-600">
                      <option value="">Todas as cidades</option>
                      {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-night-muted" aria-hidden />
                  </label>
                )}
              </div>

              <div role="group" aria-label="Filtrar por categoria" className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
                <CategoryTile segment="todas" label="Todas" count={stores.length} selected={!activeSegment} onClick={() => set('categoria', null)} />
                {categories.map((c) => (
                  <CategoryTile key={c.segment} segment={c.segment} label={c.label} count={c.count} selected={activeSegment === c.segment}
                    onClick={() => set('categoria', activeSegment === c.segment ? null : c.segment)} />
                ))}
              </div>

              <div role="group" aria-label="Filtros rápidos" className="flex flex-wrap gap-2">
                {QUICK.map((q) => (
                  <QuickChip key={q.key} label={q.label} icon={q.icon} count={quickCount(q.key)} pressed={quick[q.key]}
                    onClick={() => set(q.key, quick[q.key] ? null : '1')} />
                ))}
              </div>
            </div>
          )}

          <div id="resultados" className="mt-6 scroll-mt-20">
            {load.state === 'loading' && <StoresSkeleton />}

            {load.state === 'error' && (
              <Notice title="Não foi possível carregar as lojas" action={
                <NightButton variant="secondary" onClick={reload}><RefreshCw className="size-4" aria-hidden />Tentar de novo</NightButton>
              }>Verifique sua conexão e tente de novo.</Notice>
            )}

            {load.state === 'ready' && stores.length === 0 && (
              <Notice title="As primeiras lojas estão chegando" action={
                <NightLink to="/para-lojistas" variant="secondary"><Store className="size-4 text-brand-400" aria-hidden />Quero minha loja aqui</NightLink>
              }>Assim que uma loja publicar o cardápio no ORDENA, ela aparece nesta lista.</Notice>
            )}

            {load.state === 'ready' && stores.length > 0 && (
              <>
                <div className="mb-4 flex min-h-11 flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-night-muted" aria-live="polite">
                    {filtering
                      ? (shown.length === 0 ? 'Nenhuma loja encontrada' : `${shown.length} ${shown.length === 1 ? 'loja encontrada' : 'lojas encontradas'}`)
                      : `${stores.length} ${stores.length === 1 ? 'loja' : 'lojas'}, abertas primeiro`}
                  </p>
                  {filtering && shown.length > 0 && (
                    <NightButton variant="ghost" onClick={clear}><X className="size-4" aria-hidden />Limpar filtros</NightButton>
                  )}
                </div>

                {shown.length === 0 ? (
                  <Notice title="Nenhuma loja com esses filtros" action={
                    <NightButton variant="secondary" onClick={clear}><X className="size-4" aria-hidden />Limpar filtros</NightButton>
                  }>Tente outra categoria, cidade ou palavra.</Notice>
                ) : stores.length === 1 ? (
                  <ul className="grid gap-3"><li className="min-w-0"><StoreCard store={shown[0]} featured /></li></ul>
                ) : open.length && closed.length ? (
                  <>
                    <StoreList id="abertas" title="Abertas agora" stores={open} />
                    <StoreList id="fechadas" title="Fechadas agora" stores={closed} />
                  </>
                ) : <StoreList id="lista" stores={shown} />}
              </>
            )}
          </div>
        </div>
      </main>

      <NightFooter />
    </div>
  )
}
