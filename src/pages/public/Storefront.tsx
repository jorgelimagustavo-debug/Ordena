import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Bike, Check, ChevronDown, Clock, ImageOff, MapPin, MessageCircle, Minus, Plus, RefreshCw, Search, Share2, ShoppingBag, Store as StoreIcon, Trash2, WifiOff, X } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { errorMessage } from '@/lib/errors'
import { FULFILLMENT, money, PAYMENT_METHODS, phoneMask } from '@/lib/format'
import { isValidBrWhatsapp, whatsappUrl } from '@/lib/whatsapp'
import { changeIssue, parseMoney, phoneIssue } from '@/lib/checkout'
import { addDeviceOrder, findDeviceOrder } from '@/lib/deviceOrders'
import { linesFromCart, mergeIntoCart, rebuildLines, type ReorderChange, type ReorderLine } from '@/lib/reorder'
import { describeHours, type OpeningHours } from '@/lib/welcome'
import { bestSellers, displayPrice, etaLabel, hasPromo, matches, missingGroup, onColor, optionPrice, todayHours, toggleChoice, type SfGroup, type SfProduct } from '@/lib/storefront'
import { storePausedNote } from '@/lib/availability'
import { Button, buttonClass, cn, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { Logo, PoweredBy } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'
import { trackEvent } from '@/lib/analytics'
import { signalBridge } from '@/lib/n8nBridge'

type AddonGroup = SfGroup
type Product = SfProduct
interface Combo { id: string; name: string; description: string | null; price: number; image_path: string | null; items: { name: string; quantity: number }[] | null
  sold_out_today?: boolean }
interface Zone { id: string; name: string; fee: number; min_order_value: number; estimated_minutes: number | null }
interface Store {
  tenant: { id: string; slug: string; name: string; whatsapp_enabled: boolean; is_test: boolean }
  settings: { description: string | null; logo_path: string | null; cover_path: string | null; primary_color: string; address_line: string | null
    neighborhood: string | null; city: string | null; accepts_delivery: boolean; accepts_pickup: boolean; min_order_value: number
    default_delivery_fee: number; estimated_minutes: number; payment_methods: string[]; opening_hours?: OpeningHours | null; segment?: string | null }
  is_open: boolean
  /** loja pausou os pedidos agora (is_open já vem falso); paused_until só quando há prazo */
  paused?: boolean
  paused_until?: string | null
  features: { coupons: boolean; combos: boolean; promotions: boolean }
  categories: { id: string; name: string }[]
  products: Product[]
  combos: Combo[]
  delivery_zones: Zone[]
  best_sellers?: string[]
  /** prévia da equipe (get_storefront_preview): loja ainda não publicada */
  preview?: boolean
  published?: boolean
}
interface CartLine { key: string; product_id?: string; combo_id?: string; name: string; unit: number; quantity: number; addon_ids: string[]; addon_names: string[]; notes: string }
interface Quote { subtotal: number; delivery_fee: number; discount: number; total: number }

// Mesmo formato e chave de antes: carrinhos já salvos no navegador continuam válidos (o servidor revalida tudo).
const cartKey = (slug: string) => `ordena:cart:${slug}`

function setMeta(name: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!el) { el = document.createElement('meta'); el.name = name; document.head.appendChild(el) }
  el.content = content
}

function PriceTag({ p, className }: { p: Product; className?: string }) {
  const d = displayPrice(p)
  return (
    <p className={cn('tabular text-sm', className)}>
      {d.from && <span className="text-stone-500">A partir de </span>}
      {hasPromo(p) && !d.from && <span className="mr-1.5 text-stone-500 line-through">{money(p.price)}</span>}
      <span className={cn('font-semibold', p.out_of_stock ? 'text-stone-500' : hasPromo(p) ? 'text-success-700' : 'text-ink')}>{money(d.value)}</span>
      {p.out_of_stock && <span className="ml-2 inline-block rounded-full bg-stone-100 px-2 py-0.5 align-middle text-xs font-semibold text-stone-700">{p.sold_out_today ? 'Esgotado hoje' : 'Esgotado'}</span>}
    </p>
  )
}

function Thumb({ path, name, className, eager, muted }: { path: string | null; name: string; className?: string; eager?: boolean; muted?: boolean }) {
  const url = publicAssetUrl(path)
  if (!url) return <div aria-hidden className={cn('flex items-center justify-center bg-stone-100 text-stone-300', className)}><ImageOff className="size-6" /></div>
  return <img src={url} alt={name} loading={eager ? 'eager' : 'lazy'} decoding="async" className={cn('bg-stone-100 object-cover', muted && 'opacity-50 grayscale', className)} />
}

/** Atalho visual de "adicionar" nos cartões (o toque abre o produto para escolher opções). */
function AddHint({ className }: { className?: string }) {
  return <span aria-hidden className={cn('flex size-8 items-center justify-center rounded-full bg-white text-ink shadow-md ring-1 ring-stone-200', className)}><Plus className="size-4" strokeWidth={2.5} /></span>
}

/** Card em grade (mais vendidos, destaques, ofertas). */
function GridCard({ p, onOpen, badge }: { p: Product; onOpen: (p: Product) => void; badge?: string }) {
  return (
    <button onClick={() => onOpen(p)} disabled={p.out_of_stock} className="group text-left disabled:cursor-not-allowed">
      <div className="relative transition-transform group-active:scale-[0.98] group-disabled:scale-100">
        <Thumb path={p.image_path} name={p.name} muted={p.out_of_stock} className="aspect-[4/3] w-full rounded-sheet" />
        {badge && <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-0.5 text-xs font-semibold text-stone-800 shadow-sm">{badge}</span>}
        {hasPromo(p) && <span className="absolute right-2 top-2 rounded-full bg-success-700 px-2 py-0.5 text-xs font-semibold text-white">Oferta</span>}
        {!p.out_of_stock && <AddHint className="absolute bottom-2 right-2" />}
      </div>
      <p className={cn('mt-2 line-clamp-2 text-[15px] font-semibold leading-snug', p.out_of_stock ? 'text-stone-500' : 'text-ink')}>{p.name}</p>
      <PriceTag p={p} className="mt-0.5" />
    </button>
  )
}

/** Linha de produto da categoria: texto à esquerda, foto à direita. */
function RowCard({ p, onOpen }: { p: Product; onOpen: (p: Product) => void }) {
  return (
    <li>
      <button onClick={() => onOpen(p)} disabled={p.out_of_stock}
        className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-card px-2 py-4 text-left transition-colors active:bg-stone-50 disabled:cursor-not-allowed disabled:active:bg-transparent">
        <div className="min-w-0 flex-1">
          <p className={cn('text-[15px] font-semibold leading-snug', p.out_of_stock ? 'text-stone-500' : 'text-ink')}>{p.name}</p>
          {p.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-stone-600">{p.description}</p>}
          <PriceTag p={p} className="mt-2" />
        </div>
        {p.image_path ? (
          <div className="relative shrink-0">
            <Thumb path={p.image_path} name={p.name} muted={p.out_of_stock} className="size-24 rounded-card" />
            {!p.out_of_stock && <AddHint className="absolute bottom-1.5 right-1.5" />}
          </div>
        ) : !p.out_of_stock && <AddHint className="mt-1 shrink-0" />}
      </button>
    </li>
  )
}

/** Esqueleto com a forma da vitrine enquanto o cardápio carrega (só CSS, sem imagem). */
function StorefrontSkeleton() {
  const bar = 'rounded-full bg-stone-200/80'
  return (
    <div role="status" aria-label="Carregando o cardápio" className="min-h-dvh animate-pulse bg-white motion-reduce:animate-none">
      <div className="mx-auto h-40 max-w-3xl bg-stone-200 sm:mt-4 sm:h-52 sm:rounded-3xl" />
      <div className="mx-auto max-w-3xl px-4">
        <div className="flex gap-4 pt-4">
          <div className="-mt-12 size-20 shrink-0 rounded-sheet border-4 border-white bg-stone-200" />
          <div className="flex-1 space-y-2 pt-1"><div className={cn(bar, 'h-5 w-2/3')} /><div className={cn(bar, 'h-4 w-1/3')} /></div>
        </div>
        <div className={cn(bar, 'mt-5 h-3 w-full')} /><div className={cn(bar, 'mt-2 h-3 w-4/5')} />
        <div className="mt-6 h-12 rounded-sheet bg-stone-100" />
        <div className="mt-3 flex gap-2">{[16, 20, 16, 14].map((w, i) => <div key={i} className={cn(bar, 'h-9')} style={{ width: `${w * 4}px` }} />)}</div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3 border-b border-stone-100 py-5">
            <div className="flex-1 space-y-2"><div className={cn(bar, 'h-4 w-1/2')} /><div className={cn(bar, 'h-3 w-full')} /><div className={cn(bar, 'h-3 w-1/4')} /></div>
            <div className="size-24 rounded-card bg-stone-200" />
          </div>
        ))}
      </div>
      <span className="sr-only">Carregando…</span>
    </div>
  )
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Storefront() {
  const { slug = '' } = useParams()
  const [store, setStore] = useState<Store | null | undefined>(undefined)
  const [q, setQ] = useState('')
  const [cart, setCart] = useState<CartLine[]>(() => {
    try { return JSON.parse(localStorage.getItem(cartKey(slug)) ?? '[]') } catch { return [] }
  })
  const [selected, setSelected] = useState<Product | null>(null)
  const [cartOpen, setCartOpen] = useState(false)
  const [preparing, setPreparing] = useState<string | null>(null)
  // falha de rede ao abrir o cardápio: não é "loja não encontrada"
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [showHours, setShowHours] = useState(false)
  const [shared, setShared] = useState(false)
  const [active, setActive] = useState('')
  const [added, setAdded] = useState<{ text: string; n: number } | null>(null)
  // "Pedir de novo" (/:slug?repetir=<token>): itens guardados só neste aparelho, remontados com o cardápio de agora
  const [params, setParams] = useSearchParams()
  const [reorder, setReorder] = useState<{ number?: number; lines: ReorderLine[]; changes: ReorderChange[]; found: boolean } | null>(null)
  const chipsRef = useRef<HTMLElement>(null)
  // enquanto a página rola até a categoria tocada, o destaque não "pula" pelas seções do caminho
  const lockUntil = useRef(0)
  useEffect(() => {
    if (!added) return
    const t = setTimeout(() => setAdded(null), 2200)
    return () => clearTimeout(t)
  }, [added])

  useEffect(() => {
    supabase.rpc('get_storefront', { p_slug: slug }).then(({ data, error }) => {
      if (error) { setLoadFailed(true); return }
      setLoadFailed(false)
      // loja criada pelo assistente e ainda não publicada: só o nome, sem cardápio nem pedidos
      const d = data as (Store & { preparing?: undefined }) | { preparing: true; tenant: { name: string } } | null
      if (d?.preparing) {
        // a equipe da própria loja (logada) vê a prévia completa; visitantes só o aviso
        void supabase.auth.getSession().then(async ({ data: auth }) => {
          const pv = auth.session ? await supabase.rpc('get_storefront_preview', { p_slug: slug }) : null
          if (pv?.data && !pv.error) { setPreparing(null); setStore(pv.data as Store) }
          else { setPreparing(d.tenant.name); setStore(null) }
        })
        return
      }
      setPreparing(null); setStore((d as Store) ?? null)
    })
  }, [slug, attempt])
  useEffect(() => { localStorage.setItem(cartKey(slug), JSON.stringify(cart)) }, [cart, slug])
  useEffect(() => {
    const token = params.get('repetir')
    if (!store || !token) return
    const next = new URLSearchParams(params); next.delete('repetir'); setParams(next, { replace: true })
    if (store.preview) return
    const order = findDeviceOrder(token, store.tenant.slug)
    if (!order?.items) { setReorder({ lines: [], changes: [], found: false }); return }
    const r = rebuildLines(order.items, { products: store.products, combos: store.combos, combosEnabled: store.features.combos })
    setReorder({ number: order.number, ...r, found: true })
  }, [store, params, setParams])
  useEffect(() => {
    if (!store) return
    document.title = `${store.tenant.name} — Cardápio e pedidos online`
    setMeta('description', (store.settings.description || `Faça seu pedido em ${store.tenant.name} pelo cardápio digital.`).slice(0, 160))
    return () => { document.title = 'ORDENA' }
  }, [store])

  const filtered = useMemo(() => (store ? store.products.filter((p) => matches(p, q)) : []), [store, q])
  const searching = q.trim().length > 0

  // seções especiais (só com dados reais; somem quando vazias)
  const top = useMemo(() => (store ? bestSellers(store.best_sellers, store.products) : []), [store])
  const featured = useMemo(() => (store ? store.products.filter((p) => p.is_featured) : []), [store])
  const offers = useMemo(() => (store && store.features.promotions ? store.products.filter(hasPromo) : []), [store])
  const byCat = useMemo(() => {
    if (!store) return []
    return [
      ...store.categories.map((c) => ({ id: c.id, name: c.name, items: filtered.filter((p) => p.category_id === c.id) })),
      { id: 'outros', name: 'Outros', items: filtered.filter((p) => !p.category_id || !store.categories.some((c) => c.id === p.category_id)) },
    ].filter((g) => g.items.length > 0)
  }, [store, filtered])
  const chips = useMemo(() => [
    ...(!searching && (top.length || featured.length) ? [{ id: 'destaques', name: 'Destaques' }] : []),
    ...(!searching && offers.length ? [{ id: 'ofertas', name: 'Ofertas' }] : []),
    ...(!searching && store?.combos.length ? [{ id: 'combos', name: 'Combos' }] : []),
    ...byCat.map((g) => ({ id: g.id, name: g.name })),
  ], [searching, top.length, featured.length, offers.length, store, byCat])

  // categoria visível destacada na faixa
  useEffect(() => {
    if (!chips.length) return
    const obs = new IntersectionObserver((entries) => {
      if (Date.now() < lockUntil.current) return
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (vis) setActive(vis.target.id.replace(/^cat-/, ''))
    }, { rootMargin: '-120px 0px -60% 0px' })
    chips.forEach((c) => { const el = document.getElementById(`cat-${c.id}`); if (el) obs.observe(el) })
    return () => obs.disconnect()
  }, [chips])
  useEffect(() => {
    chipsRef.current?.querySelector<HTMLElement>(`[data-chip="${active}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [active])

  if (store === undefined && loadFailed) return (
    <div className="mx-auto max-w-md p-6 pt-10 text-center">
      <Logo className="mb-8" />
      <div className="rounded-sheet border border-line bg-white p-6 shadow-e1">
        <span aria-hidden className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-warning-50 text-warning-800"><WifiOff className="size-6" /></span>
        <h1 className="text-lg font-bold text-ink">Não foi possível abrir o cardápio</h1>
        <p className="mt-1 text-sm text-stone-600">Verifique a sua conexão e tente de novo. Os itens do seu carrinho continuam guardados.</p>
        <button type="button" onClick={() => { setLoadFailed(false); setAttempt((n) => n + 1) }} className={buttonClass('primary', 'mt-5 min-h-11 w-full')}>
          <RefreshCw className="size-4" aria-hidden />Tentar de novo
        </button>
      </div>
    </div>
  )
  if (store === undefined) return <StorefrontSkeleton />
  if (preparing !== null) return (
    <div className="mx-auto max-w-md p-10 text-center">
      <Logo className="mb-8" />
      <h1 className="text-lg font-bold text-ink">{preparing}</h1>
      <p className="mt-2 text-sm text-stone-600">Esta loja está em preparação e ainda não recebe pedidos. Volte em breve!</p>
      <Link to="/" className="mt-6 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-2">Conheça a ORDENA</Link>
    </div>
  )
  if (store === null) return (
    <div className="mx-auto max-w-md p-10 text-center">
      <Logo className="mb-8" />
      <h1 className="text-lg font-bold text-ink">Loja não encontrada ou indisponível</h1>
      <p className="mt-2 text-sm text-stone-600">Verifique o endereço ou fale com o estabelecimento.</p>
      <Link to="/" className="mt-6 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-2">Ir para a página inicial da ORDENA</Link>
    </div>
  )

  const s = store.settings
  const color = s.primary_color
  const fg = onColor(color)
  const count = cart.reduce((n, l) => n + l.quantity, 0)
  const subtotal = cart.reduce((n, l) => n + l.unit * l.quantity, 0)
  const cover = publicAssetUrl(s.cover_path)
  const logo = publicAssetUrl(s.logo_path)
  const eta = etaLabel(s.estimated_minutes)
  const today = todayHours(s.opening_hours ?? null)
  const week = describeHours(s.opening_hours ?? null)
  const address = [s.address_line, s.neighborhood, s.city].filter(Boolean).join(', ')
  const fees = store.delivery_zones.map((z) => z.fee)
  const minFee = fees.length ? Math.min(...fees) : s.default_delivery_fee
  const services = [s.accepts_delivery && 'Entrega', s.accepts_pickup && 'Retirada'].filter(Boolean) as string[]
  const open = (p: Product) => setSelected(p)

  function addLine(l: Omit<CartLine, 'key'>) {
    const key = [l.product_id ?? l.combo_id, ...l.addon_ids.slice().sort(), l.notes].join('|')
    setCart((c) => {
      const found = c.find((x) => x.key === key)
      return found ? c.map((x) => (x.key === key ? { ...x, quantity: Math.min(99, x.quantity + l.quantity) } : x)) : [...c, { ...l, key }]
    })
    setAdded((a) => ({ text: `${l.quantity > 1 ? `${l.quantity}x ` : ''}${l.name} no carrinho`, n: (a?.n ?? 0) + 1 }))
  }
  async function share() {
    const url = `${location.origin}/${store!.tenant.slug}`
    try {
      if (navigator.share) { await navigator.share({ title: store!.tenant.name, url }); return }
      await navigator.clipboard.writeText(url); setShared(true); setTimeout(() => setShared(false), 2500)
    } catch { /* compartilhamento cancelado */ }
  }
  function go(id: string) {
    setActive(id)
    lockUntil.current = Date.now() + 900
    document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <div className="min-h-dvh bg-white pb-32" style={{ ['--store' as string]: color }}>
      {store.preview && !store.published && (
        <div className="bg-warning-200 px-4 py-2 text-center text-xs font-medium text-warning-800">
          Prévia da sua loja: só a equipe vê. Os pedidos ficam desativados até você publicar.{' '}
          <Link to={`/app/${store.tenant.slug}/configurar`} className="underline">Voltar ao assistente</Link>
        </div>
      )}
      {store.tenant.is_test && <div className="bg-violet-600 px-4 py-1.5 text-center text-xs font-medium text-white">Loja de teste — pedidos não são reais</div>}

      <header>
        <div className="relative mx-auto max-w-3xl overflow-hidden sm:mt-4 sm:rounded-3xl" style={{ backgroundColor: color, color: fg }}>
          {cover && <img src={cover} alt="" fetchPriority="high" className="absolute inset-0 size-full object-cover" />}
          {cover && <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-black/20" />}
          <div className="relative flex h-40 flex-col justify-between p-4 sm:h-52" style={cover ? { color: '#fff' } : undefined}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider opacity-90">Cardápio digital</span>
              <button onClick={share} aria-label="Compartilhar a loja" className="-mr-1.5 -mt-1.5 grid size-11 place-items-center rounded-full bg-black/15 backdrop-blur-sm hover:bg-black/25">
                <Share2 className="size-4" aria-hidden />
              </button>
            </div>
            {!cover && <p className="text-center text-2xl font-bold uppercase leading-tight tracking-tight sm:text-3xl">{store.tenant.name}</p>}
            <span />
          </div>
        </div>

        <div className="mx-auto max-w-3xl px-4">
          <div className="flex gap-4 pt-4">
            <div className="-mt-12 size-20 shrink-0 overflow-hidden rounded-sheet border-4 border-white bg-white shadow-md sm:size-24">
              {logo ? <img src={logo} alt={`Logo ${store.tenant.name}`} className="size-full object-cover" />
                : <div className="flex size-full items-center justify-center text-3xl font-bold" style={{ backgroundColor: color, color: fg }}>{store.tenant.name[0]}</div>}
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold leading-tight text-ink sm:text-2xl">{store.tenant.name}</h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', store.is_open ? 'bg-success-50 text-success-700' : 'bg-danger-50 text-danger-700')}>
                  {store.is_open ? 'Aberto agora' : store.paused ? 'Pausada agora' : 'Fechado agora'}
                </span>
                {eta && <span className="flex items-center gap-1 text-stone-600"><Clock className="size-3.5" aria-hidden />{eta}</span>}
              </div>
            </div>
          </div>

          {s.description && <p className="mt-3 text-sm leading-relaxed text-stone-600">{s.description}</p>}

          <ul className="mt-3 flex flex-wrap gap-y-1 text-sm text-stone-600 [&>li+li]:before:mx-2 [&>li+li]:before:text-stone-300 [&>li+li]:before:content-['•']">
            {services.length > 0 && <li>{services.join(' e ')}</li>}
            {s.accepts_delivery && <li>{minFee > 0 ? `Taxa de entrega ${fees.length > 1 ? 'a partir de ' : ''}${money(minFee)}` : 'Entrega grátis'}</li>}
            {s.min_order_value > 0 && <li>Pedido mínimo {money(s.min_order_value)}</li>}
          </ul>

          {(today || address) && (
            <div className="mt-3 rounded-sheet border border-line text-sm">
              {today && (
                <button onClick={() => setShowHours((v) => !v)} aria-expanded={showHours} className="flex w-full items-center justify-between px-4 py-3 text-left">
                  <span className="flex items-center gap-2 text-stone-800"><Clock className="size-4 text-stone-500" aria-hidden />{today}</span>
                  <span className="flex items-center gap-1 text-xs text-stone-500">Horários<ChevronDown className={cn('size-4 transition-transform', showHours && 'rotate-180')} /></span>
                </button>
              )}
              {today && showHours && (
                <div className="space-y-1 border-t border-stone-100 px-4 py-3 text-stone-700">
                  {week.open.map((l) => <p key={l}>{l}</p>)}
                  {week.closed.map((l) => <p key={l} className="text-danger-700">Fechado: {l}</p>)}
                </div>
              )}
              {address && (
                <p className={cn('flex items-start gap-2 px-4 py-3 text-stone-700', today && 'border-t border-stone-100')}>
                  <MapPin className="mt-0.5 size-4 shrink-0 text-stone-500" aria-hidden />{address}
                </p>
              )}
            </div>
          )}
          {!store.is_open && (
            <div className="mt-3 flex items-start gap-3 rounded-sheet bg-danger-50 px-4 py-3 text-sm text-danger-700">
              <StoreIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {store.paused
                ? <p><span className="font-semibold">{storePausedNote(store.paused_until)}</span>{' '}Você pode ver o cardápio e pedir quando ela voltar.</p>
                : <p><span className="font-semibold">A loja não está recebendo pedidos agora.</span>{' '}
                  {today && today !== 'Hoje: fechado' ? `${today}. ` : ''}Você pode ver o cardápio e pedir quando ela abrir.</p>}
            </div>
          )}
          {shared && <p role="status" className="mt-2 text-xs text-success-700">Link da loja copiado</p>}
        </div>
      </header>

      <div className="sticky top-0 z-20 mt-4 border-b border-stone-100 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-3xl px-4 pt-2">
          <label className="relative block">
            <span className="sr-only">Buscar no cardápio</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-stone-400" aria-hidden />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="O que você está procurando?"
              className="w-full rounded-sheet bg-stone-100 py-3 pl-12 pr-12 text-base text-ink placeholder:text-stone-500 focus:bg-white focus-visible:outline-offset-0" />
            {q && <button onClick={() => setQ('')} aria-label="Limpar busca" className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-stone-500 hover:text-ink"><X className="size-4" aria-hidden /></button>}
          </label>
          <nav ref={chipsRef} aria-label="Categorias" className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 pb-2.5 text-sm [scrollbar-width:none] [mask-image:linear-gradient(to_right,transparent,#000_12px,#000_calc(100%-24px),transparent)]">
            {chips.map((c) => (
              <button key={c.id} data-chip={c.id} onClick={() => go(c.id)} aria-current={active === c.id ? 'true' : undefined}
                className={cn('min-h-10 shrink-0 rounded-full px-4 font-medium transition-colors', active === c.id ? 'shadow-sm' : 'bg-stone-50 text-stone-700 ring-1 ring-inset ring-stone-200 hover:bg-stone-100')}
                style={active === c.id ? { backgroundColor: color, color: fg } : undefined}>
                {c.name}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <main className="mx-auto max-w-3xl space-y-8 px-4 pt-5">
        {searching && <p className="text-sm text-stone-500" role="status">{filtered.length} {filtered.length === 1 ? 'item encontrado' : 'itens encontrados'} para “{q.trim()}”</p>}

        {!searching && offers.length > 0 && (
          <button onClick={() => go('ofertas')} className="block w-full rounded-sheet p-5 text-left" style={{ backgroundColor: `${color}1A` }}>
            <p className="text-sm font-bold uppercase tracking-wide" style={{ color }}>Oferta especial</p>
            <p className="mt-1 text-lg font-bold text-ink">{offers.length === 1 ? `${offers[0].name} com desconto` : `${offers.length} produtos com desconto`}</p>
            <p className="mt-0.5 text-sm text-stone-600">Toque para ver as ofertas de hoje.</p>
          </button>
        )}

        {!searching && (top.length > 0 || featured.length > 0) && (
          <section id="cat-destaques" className="scroll-mt-36 space-y-6">
            {top.length > 0 && <div>
              <h2 className="mb-3 text-xl font-bold tracking-tight text-ink">Mais vendidos</h2>
              <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
                {top.map((p, i) => <GridCard key={p.id} p={p} onOpen={open} badge={`${i + 1}º`} />)}
              </div>
            </div>}
            {featured.filter((p) => !top.includes(p)).length > 0 && <div>
              <h2 className="mb-3 text-xl font-bold tracking-tight text-ink">Destaques</h2>
              <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
                {featured.filter((p) => !top.includes(p)).map((p) => <GridCard key={p.id} p={p} onOpen={open} />)}
              </div>
            </div>}
          </section>
        )}

        {!searching && offers.length > 0 && (
          <section id="cat-ofertas" className="scroll-mt-36">
            <h2 className="mb-3 text-xl font-bold tracking-tight text-ink">Ofertas</h2>
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">{offers.map((p) => <GridCard key={p.id} p={p} onOpen={open} />)}</div>
          </section>
        )}

        {!searching && store.combos.length > 0 && (
          <section id="cat-combos" className="scroll-mt-36">
            <h2 className="mb-3 text-xl font-bold tracking-tight text-ink">Combos</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {store.combos.map((c) => (
                <button key={c.id} onClick={() => addLine({ combo_id: c.id, name: c.name, unit: c.price, quantity: 1, addon_ids: [], addon_names: [], notes: '' })}
                  disabled={!store.is_open || c.sold_out_today} aria-label={c.sold_out_today ? `Combo ${c.name}: esgotado hoje` : `Adicionar combo ${c.name} ao carrinho`}
                  className="flex items-center gap-3 rounded-sheet border border-line p-3 text-left transition-colors active:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60">
                  {c.image_path && <Thumb path={c.image_path} name={c.name} className="size-20 shrink-0 rounded-card" />}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{c.name}</p>
                    <p className="line-clamp-2 text-sm text-stone-600">{c.items?.map((i) => `${i.quantity}x ${i.name}`).join(' + ')}</p>
                    <p className="tabular mt-1 font-semibold">{money(c.price)}
                      {c.sold_out_today && <span className="ml-2 inline-block rounded-full bg-stone-100 px-2 py-0.5 align-middle text-xs font-semibold text-stone-700">Esgotado hoje</span>}</p>
                  </div>
                  {store.is_open && !c.sold_out_today && <AddHint className="shrink-0" />}
                </button>
              ))}
            </div>
          </section>
        )}

        {byCat.map((g) => (
          <section key={g.id} id={`cat-${g.id}`} className="scroll-mt-36">
            <h2 className="text-xl font-bold tracking-tight text-ink">{g.name}</h2>
            <ul className="divide-y divide-stone-100">{g.items.map((p) => <RowCard key={p.id} p={p} onOpen={open} />)}</ul>
          </section>
        ))}
        {byCat.length === 0 && <p className="py-10 text-center text-sm text-stone-500">Nenhum item encontrado.</p>}
        <footer className="flex flex-col items-center gap-2 border-t border-stone-100 pt-6 pb-6"><PoweredBy /><LegalLinks /></footer>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div role="status" aria-live="polite" className="pointer-events-none mx-auto mb-2 flex max-w-3xl justify-center">
          {added && (
            <p key={added.n} className="sf-rise flex items-center gap-2 rounded-full bg-success-700 px-4 py-2 text-sm font-medium text-white shadow-lg">
              <Check className="size-4" strokeWidth={3} aria-hidden />{added.text}
            </p>
          )}
        </div>
        <button onClick={() => setCartOpen(true)}
          className="mx-auto flex w-full max-w-3xl items-center justify-between rounded-sheet bg-ink px-5 py-3.5 text-left text-white shadow-xl">
          <span className="flex items-center gap-3">
            <span className="relative"><ShoppingBag className="size-6" aria-hidden />
              {count > 0 && <span key={added?.n ?? 0} className="sf-bump absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full text-[11px] font-bold" style={{ backgroundColor: color, color: fg }}>{count}</span>}
            </span>
            <span>
              <span className="block font-semibold">Ver meu carrinho</span>
              <span className="block text-xs text-stone-300">{count > 0 ? `${count} ${count === 1 ? 'item' : 'itens'}` : 'Seus produtos aparecerão aqui'}</span>
            </span>
          </span>
          <span className="tabular text-lg font-semibold">{money(subtotal)}</span>
        </button>
      </div>

      {selected && <ProductModal product={selected} open={store.is_open} closedNote={store.paused ? storePausedNote(store.paused_until).replace(/\.$/, '') : today && today !== 'Hoje: fechado' ? today : null} onClose={() => setSelected(null)}
        onAdd={(l) => { addLine(l); setSelected(null) }} />}
      {reorder && <ReorderModal data={reorder} isOpen={store.is_open} paused={!!store.paused} cartCount={cart.length} onClose={() => setReorder(null)}
        onConfirm={() => { setCart((c) => mergeIntoCart(c, reorder.lines)); setReorder(null); setCartOpen(true) }} />}
      {cartOpen && <Checkout store={store} cart={cart} setCart={setCart} onClose={() => setCartOpen(false)} />}
    </div>
  )
}

function ProductModal({ product, open, closedNote, onClose, onAdd }:
  { product: Product; open: boolean; closedNote: string | null; onClose: () => void; onAdd: (l: Omit<CartLine, 'key'>) => void }) {
  const [qty, setQty] = useState(1)
  const [chosen, setChosen] = useState<Record<string, string[]>>({})
  const [notes, setNotes] = useState('')
  const all = product.addon_groups.flatMap((g) => g.addons)
  const ids = Object.values(chosen).flat()
  const addonsTotal = all.filter((a) => ids.includes(a.id)).reduce((s, a) => s + a.price, 0)
  const invalid = missingGroup(product.addon_groups, chosen)

  function toggle(g: AddonGroup, id: string) {
    setChosen((c) => toggleChoice(c, g, id))
  }

  return (
    <Modal open onClose={onClose} title={product.name}
      footer={<>
        <div className="mr-auto flex items-center gap-2">
          <button type="button" aria-label="Diminuir" disabled={qty <= 1} onClick={() => setQty(Math.max(1, qty - 1))}
            className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line-strong text-stone-800 active:bg-stone-100 disabled:border-line disabled:text-stone-300"><Minus className="size-4" /></button>
          <span className="tabular w-6 text-center font-semibold" aria-live="polite">{qty}</span>
          <button type="button" aria-label="Aumentar" disabled={qty >= 99} onClick={() => setQty(Math.min(99, qty + 1))}
            className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line-strong text-stone-800 active:bg-stone-100 disabled:border-line disabled:text-stone-300"><Plus className="size-4" /></button>
        </div>
        <Button className="min-h-11 flex-1 rounded-card text-[15px] sm:flex-none" disabled={!open || !!invalid} onClick={() => onAdd({ product_id: product.id, name: product.name, unit: product.final_price + addonsTotal,
          quantity: qty, addon_ids: ids, addon_names: all.filter((a) => ids.includes(a.id)).map((a) => a.name), notes: notes.trim() })}>
          {open ? `Adicionar ${money((product.final_price + addonsTotal) * qty)}` : 'Loja fechada'}
        </Button>
      </>}>
      {product.image_path && <img src={publicAssetUrl(product.image_path)!} alt={product.name} className="aspect-[4/3] max-h-64 w-full rounded-card bg-stone-100 object-cover" />}
      {!open && (
        <p className="rounded-card bg-danger-50 px-3 py-2 text-sm text-danger-700">
          A loja não está recebendo pedidos agora.{closedNote ? ` ${closedNote}.` : ''}
        </p>
      )}
      <PriceTag p={product} className="text-base" />
      {product.description && <p className="text-sm text-stone-600">{product.description}</p>}
      {product.addon_groups.map((g) => (
        <fieldset key={g.id}>
          <legend className="flex w-full justify-between text-sm font-semibold">
            <span>{g.name}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', g.min_select > 0 ? 'bg-ink text-white' : 'bg-stone-100 text-stone-600')}>
              {g.min_select > 0 ? `Obrigatório · ${g.min_select === g.max_select ? `escolha ${g.max_select}` : `${g.min_select} a ${g.max_select}`}` : `Opcional · até ${g.max_select}`}
            </span>
          </legend>
          <div className="mt-2 divide-y divide-stone-100 overflow-hidden rounded-card border border-line">
            {g.addons.map((a) => {
              const label = optionPrice(product, g, a.price, money)
              const full = !(chosen[g.id]?.includes(a.id)) && g.max_select > 1 && (chosen[g.id]?.length ?? 0) >= g.max_select
              return (
                <label key={a.id} className={cn('flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm transition-colors has-[:checked]:bg-stone-50 has-[:checked]:font-medium',
                  full && 'cursor-not-allowed text-stone-400')}>
                  <span>{a.name}{label && <span className={cn('tabular ml-2', label.startsWith('+') ? 'text-stone-500' : 'text-stone-700')}>{label}</span>}</span>
                  <input type={g.max_select === 1 ? 'radio' : 'checkbox'} name={g.id} className="size-5 shrink-0 accent-ink" disabled={full}
                    checked={chosen[g.id]?.includes(a.id) ?? false} onChange={() => toggle(g, a.id)} />
                </label>
              )
            })}
          </div>
        </fieldset>
      ))}
      <Field label="Alguma observação?" hint="Ex.: sem cebola, ponto da carne, cortar em 8 pedaços"><Textarea maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Escreva aqui" /></Field>
      {invalid && open && <p className="text-sm font-medium text-stone-700">Escolha {invalid.name.toLowerCase()} para adicionar.</p>}
    </Modal>
  )
}

function changeText(c: ReorderChange): string {
  switch (c.kind) {
    case 'gone': return `${c.name} saiu do cardápio`
    case 'sold_out': return c.today ? `${c.name} está esgotado hoje` : `${c.name} está esgotado agora`
    case 'options': return `${c.name}: as opções mudaram, escolha de novo no cardápio`
    case 'addon_gone': return `${c.name}: "${c.addon}" não está mais disponível e ficou de fora`
    case 'price': return `${c.name} mudou de preço: ${money(c.from)} → ${money(c.to)}`
  }
}

/** Resumo do "Pedir de novo": o que entra no carrinho (preço de agora) e o que mudou. Nada é enviado à loja aqui. */
function ReorderModal({ data, isOpen, paused, cartCount, onClose, onConfirm }: {
  data: { number?: number; lines: ReorderLine[]; changes: ReorderChange[]; found: boolean }
  isOpen: boolean; paused: boolean; cartCount: number; onClose: () => void; onConfirm: () => void
}) {
  const title = data.number ? `Pedir de novo: pedido nº ${data.number}` : 'Pedir de novo'
  if (!data.found || data.lines.length === 0) return (
    <Modal open onClose={onClose} title={title} footer={<Button className="w-full sm:w-auto" onClick={onClose}>Ver cardápio</Button>}>
      <p className="text-sm text-stone-700">{data.found
        ? 'Nenhum item desse pedido está disponível no cardápio agora.'
        : 'Não encontramos os itens desse pedido neste aparelho. Monte o pedido pelo cardápio.'}</p>
      {data.changes.length > 0 && <ul className="space-y-1.5 text-sm text-stone-700">{data.changes.map((c, i) =>
        <li key={i} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-600" aria-hidden />{changeText(c)}</li>)}</ul>}
    </Modal>
  )
  const total = data.lines.reduce((sum, l) => sum + l.unit * l.quantity, 0)
  return (
    <Modal open onClose={onClose} title={title} footer={<>
      <Button variant="secondary" className="min-h-11 flex-1 whitespace-nowrap sm:flex-none" onClick={onClose}>Agora não</Button>
      <Button className="min-h-11 flex-[2] whitespace-nowrap sm:flex-none" onClick={onConfirm}><ShoppingBag className="size-4" aria-hidden />Colocar no carrinho</Button>
    </>}>
      <p className="text-sm text-stone-700">Itens com o preço de hoje. O valor final, com entrega e descontos, aparece antes de enviar.</p>
      <ul className="divide-y divide-stone-100 rounded-card border border-stone-200 text-sm">
        {data.lines.map((l, i) => (
          <li key={i} className="flex items-start justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0">
              <p className="font-semibold text-ink">{l.quantity}x {l.name}</p>
              {l.addon_names.length > 0 && <p className="text-stone-500">{l.addon_names.join(', ')}</p>}
              {l.notes && <p className="text-stone-500">Obs.: {l.notes}</p>}
            </div>
            <span className="tabular shrink-0 font-semibold">{money(l.unit * l.quantity)}</span>
          </li>
        ))}
        <li className="flex justify-between px-3 py-2.5 font-semibold"><span>Itens</span><span className="tabular">{money(total)}</span></li>
      </ul>
      {data.changes.length > 0 && (
        <div role="status" className="rounded-card border border-warning-200 bg-warning-50 p-3">
          <p className="text-sm font-semibold text-warning-800">O que mudou desde o seu pedido</p>
          <ul className="mt-1.5 space-y-1.5 text-sm text-warning-800">{data.changes.map((c, i) =>
            <li key={i} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{changeText(c)}</li>)}</ul>
        </div>
      )}
      {cartCount > 0 && <p className="text-sm text-stone-600">Os itens serão somados ao que já está no seu carrinho.</p>}
      {!isOpen && <p className="text-sm text-stone-600">{paused ? 'A loja pausou os pedidos agora. Os itens ficam no carrinho para quando ela voltar.'
        : 'A loja está fechada agora. Os itens ficam no carrinho para quando ela abrir.'}</p>}
    </Modal>
  )
}

function Checkout({ store, cart, setCart, onClose }: { store: Store; cart: CartLine[]; setCart: (c: CartLine[]) => void; onClose: () => void }) {
  const s = store.settings
  const [fulfillment, setFulfillment] = useState<'delivery' | 'pickup'>(s.accepts_delivery ? 'delivery' : 'pickup')
  const [name, setName] = useState(() => localStorage.getItem('ordena:name') ?? '')
  const [phone, setPhone] = useState(() => localStorage.getItem('ordena:phone') ?? '')
  const [phoneTouched, setPhoneTouched] = useState(false)
  const [address, setAddress] = useState({ street: '', number: '', complement: '', neighborhood: '', reference: '' })
  const [zone, setZone] = useState('')
  const [payment, setPayment] = useState(s.payment_methods[0] ?? 'pix')
  const [changeFor, setChangeFor] = useState('')
  const [coupon, setCoupon] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState('')
  const [notes, setNotes] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ number: number; token: string; url: string | null; total: number; fulfillment: string; payment: string } | null>(null)

  const items = cart.map((l) => ({ product_id: l.product_id, combo_id: l.combo_id, quantity: l.quantity, addon_ids: l.addon_ids, notes: l.notes }))
  const itemsKey = JSON.stringify(items)
  const count = cart.reduce((n, l) => n + l.quantity, 0)

  // entrega com regiões cadastradas exige a região: sem ela o servidor sempre recusa a cotação,
  // então mostramos o mesmo aviso sem fazer a chamada (antes gerava um 400 a cada abertura do checkout)
  const needsZone = fulfillment === 'delivery' && store.delivery_zones.length > 0 && !zone
  useEffect(() => {
    if (cart.length === 0) return
    if (needsZone) { setQuote(null); setQuoteError('Selecione a região de entrega'); setQuoting(false); return }
    setQuoting(true)
    let current = true // resposta de uma cotação antiga (ex.: entrega → retirada) nunca sobrescreve a nova
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('quote_order', { p_slug: store.tenant.slug, p_items: items, p_fulfillment: fulfillment,
        p_zone_id: zone || null, p_coupon_code: appliedCoupon || null })
      if (!current) return
      if (error) { setQuote(null); setQuoteError(errorMessage(error)) } else { setQuote(data as Quote); setQuoteError('') }
      setQuoting(false)
    }, 250)
    return () => { current = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, fulfillment, zone, appliedCoupon, store.tenant.slug])

  const pIssue = phoneTouched ? phoneIssue(phone) : null
  const cIssue = payment === 'cash' ? changeIssue(changeFor, quote?.total, money) : null
  const couponFailed = !!appliedCoupon && quote === null && !!quoteError
  const blockedBy = store.paused ? storePausedNote(store.paused_until)
    : !store.is_open ? 'A loja está fechada no momento.'
    : store.preview && !store.published ? 'Prévia: publique a loja para receber pedidos.'
    : quoteError ? 'Confira o aviso no resumo do pedido.'
    : cIssue ? 'Confira o valor do troco.' : null
  const zoneFee = (fee: number) => fee > 0 ? money(fee) : 'grátis'
  const eta = etaLabel(s.estimated_minutes)

  function setQty(key: string, q: number) { setCart(cart.map((x) => x.key === key ? { ...x, quantity: Math.min(99, Math.max(1, q)) } : x)) }

  async function submit(e: FormEvent) {
    e.preventDefault(); setError('')
    if (store.preview && !store.published) return setError('Prévia: publique a loja para receber pedidos.')
    if (phoneIssue(phone)) { setPhoneTouched(true); return setError('Confira o telefone com DDD.') }
    if (cIssue) return setError(cIssue)
    setSending(true)
    localStorage.setItem('ordena:name', name); localStorage.setItem('ordena:phone', phone)
    const { data, error } = await supabase.rpc('place_order', {
      p_slug: store.tenant.slug, p_customer_name: name, p_customer_phone: phone, p_fulfillment: fulfillment, p_payment_method: payment,
      p_items: items, p_address: fulfillment === 'delivery' ? address : null, p_zone_id: zone || null,
      p_change_for: payment === 'cash' ? parseMoney(changeFor) : null, p_notes: notes || null,
      p_coupon_code: appliedCoupon || null,
    })
    setSending(false)
    if (error) return setError(errorMessage(error))
    const r = data as { number: number; public_token: string; whatsapp_number: string | null; whatsapp_message: string | null }
    // O pedido JÁ está gravado no banco (fonte da verdade). O WhatsApp só encaminha a mensagem à loja.
    const url = r.whatsapp_number && r.whatsapp_message && isValidBrWhatsapp(r.whatsapp_number)
      ? whatsappUrl(r.whatsapp_number, r.whatsapp_message) : null
    setCart([])
    // análise de uso: só o tipo do pedido (nada do cliente, itens ou valores); lojas de teste ficam de fora
    // ponte n8n (desligada por padrão): só o token vai para a Edge Function, que monta o evento no servidor
    signalBridge({ type: 'order.created', token: r.public_token }, store.tenant)
    if (!store.tenant.is_test) trackEvent('order_created', { tenant_id: store.tenant.id, fulfillment, payment_method: payment, items: items.length, coupon: !!appliedCoupon })
    // Guarda só neste navegador o atalho para o acompanhamento ("Pedidos neste aparelho"); nada vai para o servidor.
    addDeviceOrder({ token: r.public_token, number: r.number, store_slug: store.tenant.slug, store_name: store.tenant.name,
      placed_at: new Date().toISOString(), total: quote?.total ?? 0, fulfillment, items: linesFromCart(cart) })
    setDone({ number: r.number, token: r.public_token, url, total: quote?.total ?? 0, fulfillment, payment })
  }

  if (done) return (
    <Modal open onClose={onClose} title={`Pedido #${done.number} registrado`}>
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-success-50 text-success-700"><Check className="size-7" strokeWidth={3} aria-hidden /></span>
        <p className="text-lg font-semibold text-ink">Pedido feito!</p>
        <p className="text-sm text-stone-700">Seu pedido foi registrado e está <strong>aguardando confirmação</strong> do estabelecimento.</p>
      </div>
      <dl className="tabular grid grid-cols-3 gap-2 rounded-card bg-stone-50 p-3 text-center text-sm">
        <div><dt className="text-xs text-stone-500">Valor</dt><dd className="font-semibold">{money(done.total)}</dd></div>
        <div><dt className="text-xs text-stone-500">Recebimento</dt><dd className="font-semibold">{FULFILLMENT[done.fulfillment]}</dd></div>
        <div><dt className="text-xs text-stone-500">Pagamento</dt><dd className="font-semibold">{PAYMENT_METHODS[done.payment] ?? done.payment}</dd></div>
      </dl>
      {done.url && <div className="space-y-2 rounded-card border border-success-200 bg-success-50 p-3">
        <p className="text-sm font-medium text-success-700">Último passo: mande o resumo para a loja no WhatsApp e agilize a confirmação.</p>
        <a href={done.url} target="_blank" rel="noopener noreferrer"
          onClick={() => { void supabase.rpc('mark_whatsapp_opened', { p_token: done.token }) }}
          className="flex min-h-12 items-center justify-center gap-2 rounded-card bg-success-600 px-4 py-3 text-center font-semibold text-white hover:bg-success-700">
          <MessageCircle className="size-5" aria-hidden />Enviar pedido no WhatsApp da loja
        </a>
        <p className="text-center text-xs text-success-700">Abre o WhatsApp com o resumo pronto. É só tocar em enviar.</p>
      </div>}
      <div className="grid gap-2">
        <Link to={`/pedido/${done.token}`} className={cn('flex min-h-11 items-center justify-center rounded-card px-4 text-sm font-semibold',
          done.url ? 'border border-stone-300 text-stone-800' : 'bg-ink text-white')}>Acompanhar pedido</Link>
        <button type="button" onClick={onClose} className="min-h-11 rounded-card text-sm font-medium text-stone-600 underline-offset-2 hover:underline">Voltar ao cardápio</button>
      </div>
      <p className="text-center text-xs text-stone-500">O atalho fica salvo em <Link to="/pedidos" className="inline-flex min-h-11 items-center font-medium text-stone-700 underline underline-offset-2">Pedidos neste aparelho</Link>.</p>
    </Modal>
  )

  const sectionTitle = 'text-sm font-semibold uppercase tracking-wide text-stone-500'
  return (
    <Modal open onClose={onClose} title="Seu carrinho" wide footer={cart.length > 0 ? (
      <div className="w-full space-y-2 pb-[env(safe-area-inset-bottom)]">
        {error && <p role="alert" className="flex items-start gap-2 rounded-control bg-danger-50 px-3 py-2 text-sm font-medium text-danger-700"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{error}</p>}
        {!error && blockedBy && <p className="text-center text-sm font-medium text-warning-800">{blockedBy}</p>}
        <Button type="submit" form="checkout-form" loading={sending} disabled={!store.is_open || !quote || (store.preview && !store.published)}
          className="min-h-12 w-full justify-between! rounded-card! px-5 text-base">
          <span>{sending ? 'Registrando…' : 'Registrar pedido'}</span>
          {quote && !sending && <span className="tabular">{money(quote.total)}</span>}
        </Button>
      </div>) : undefined}>
      {cart.length > 0 && <div className="flex items-center justify-between">
        <h3 className={sectionTitle}>{count} {count === 1 ? 'item' : 'itens'}</h3>
        <button type="button" onClick={onClose} className="-my-2 min-h-11 text-sm font-medium text-stone-700 underline underline-offset-2">Adicionar mais itens</button>
      </div>}
      <ul className="divide-y divide-stone-100">
        {cart.map((l) => (
          <li key={l.key} className="py-3 text-sm">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-ink">{l.quantity}x {l.name}</p>
                {l.addon_names.length > 0 && <p className="text-xs text-stone-600">+ {l.addon_names.join(', ')}</p>}
                {l.notes && <p className="text-xs text-stone-600">Obs: {l.notes}</p>}
              </div>
              <span className="tabular font-semibold text-ink">{money(l.unit * l.quantity)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center rounded-full border border-stone-300">
                <button type="button" aria-label={`Diminuir ${l.name}`} disabled={l.quantity <= 1} onClick={() => setQty(l.key, l.quantity - 1)}
                  className="flex size-11 items-center justify-center rounded-full active:bg-stone-100 disabled:text-stone-300"><Minus className="size-4" /></button>
                <span className="tabular w-7 text-center font-semibold"><span className="sr-only">Quantidade: </span>{l.quantity}</span>
                <button type="button" aria-label={`Aumentar ${l.name}`} disabled={l.quantity >= 99} onClick={() => setQty(l.key, l.quantity + 1)}
                  className="flex size-11 items-center justify-center rounded-full active:bg-stone-100 disabled:text-stone-300"><Plus className="size-4" /></button>
              </div>
              <button type="button" aria-label={`Remover ${l.name}`} onClick={() => setCart(cart.filter((x) => x.key !== l.key))}
                className="flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-danger-700 active:bg-danger-50"><Trash2 className="size-4" aria-hidden />Remover</button>
            </div>
          </li>
        ))}
      </ul>
      {cart.length === 0 ? (
        <div className="space-y-3 py-6 text-center">
          <ShoppingBag className="mx-auto size-10 text-stone-300" aria-hidden />
          <p className="text-sm text-stone-600">Seu carrinho está vazio. Escolha os produtos no cardápio.</p>
          <Button type="button" variant="secondary" onClick={onClose}>Ver cardápio</Button>
        </div>
      ) : (
        <form id="checkout-form" onSubmit={submit} className="space-y-5 border-t border-line pt-4">
          <section className="space-y-2">
            <h3 className={sectionTitle}>Como você quer receber?</h3>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de entrega">
              {(['delivery', 'pickup'] as const).filter((f) => (f === 'delivery' ? s.accepts_delivery : s.accepts_pickup)).map((f) => {
                const on = fulfillment === f
                const Icon = f === 'delivery' ? Bike : StoreIcon
                const sub = f === 'delivery'
                  ? [store.delivery_zones.length > 0 ? 'Taxa por região' : `Taxa ${zoneFee(s.default_delivery_fee)}`, eta].filter(Boolean).join(' · ')
                  : 'No balcão, sem taxa'
                return (
                  <button type="button" key={f} role="radio" aria-checked={on} onClick={() => setFulfillment(f)}
                    className={cn('flex min-h-16 items-start gap-2 rounded-card border-2 p-3 text-left transition-colors', on ? 'border-ink bg-stone-50' : 'border-line')}>
                    <Icon className={cn('mt-0.5 size-5 shrink-0', on ? 'text-ink' : 'text-stone-500')} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink">{FULFILLMENT[f]}</span>
                      <span className="block text-xs text-stone-600">{sub}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          <section className="space-y-3">
            <h3 className={sectionTitle}>Seus dados</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Seu nome"><Input required minLength={2} autoComplete="name" enterKeyHint="next" value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="WhatsApp" hint="Usado pela loja para falar com você sobre o pedido." error={pIssue ?? undefined}>
                <Input required inputMode="tel" autoComplete="tel" enterKeyHint="next" value={phone} aria-invalid={!!pIssue}
                  onBlur={() => setPhoneTouched(true)} onChange={(e) => setPhone(phoneMask(e.target.value))} placeholder="(00) 00000-0000"
                  className={pIssue ? 'border-danger-600!' : undefined} /></Field>
            </div>
          </section>

          {fulfillment === 'delivery' && (
            <section className="space-y-3">
              <h3 className={sectionTitle}>Endereço de entrega</h3>
              <div className="grid grid-cols-6 gap-3">
                {store.delivery_zones.length > 0 && (
                  <div className="col-span-6"><Field label="Região de entrega">
                    <Select required value={zone} onChange={(e) => setZone(e.target.value)}>
                      <option value="">Selecione…</option>
                      {store.delivery_zones.map((z) => <option key={z.id} value={z.id}>{z.name} — {money(z.fee)}</option>)}
                    </Select></Field></div>
                )}
                <div className="col-span-6 sm:col-span-4"><Field label="Rua"><Input required autoComplete="address-line1" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} /></Field></div>
                <div className="col-span-2"><Field label="Número"><Input inputMode="text" placeholder="123 ou s/n" value={address.number} onChange={(e) => setAddress({ ...address, number: e.target.value })} /></Field></div>
                <div className="col-span-4 sm:col-span-3"><Field label="Bairro"><Input autoComplete="address-level3" value={address.neighborhood} onChange={(e) => setAddress({ ...address, neighborhood: e.target.value })} /></Field></div>
                <div className="col-span-6 sm:col-span-3"><Field label="Complemento"><Input autoComplete="address-line2" placeholder="Apto, bloco, casa" value={address.complement} onChange={(e) => setAddress({ ...address, complement: e.target.value })} /></Field></div>
                <div className="col-span-6"><Field label="Ponto de referência"><Input placeholder="Ex.: em frente à padaria" value={address.reference} onChange={(e) => setAddress({ ...address, reference: e.target.value })} /></Field></div>
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h3 className={sectionTitle}>Pagamento</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`Pagamento na ${fulfillment === 'delivery' ? 'entrega' : 'retirada'}`} hint="Você paga direto para a loja; nada é cobrado agora.">
                <Select value={payment} onChange={(e) => setPayment(e.target.value)}>
                  {s.payment_methods.map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m] ?? m}</option>)}
                </Select>
              </Field>
              {payment === 'cash' && <Field label="Troco para" hint="Deixe em branco se não precisar de troco." error={cIssue ?? undefined}>
                <Input inputMode="decimal" value={changeFor} aria-invalid={!!cIssue} onChange={(e) => setChangeFor(e.target.value)} placeholder="Ex.: 100"
                  className={cIssue ? 'border-danger-600!' : undefined} /></Field>}
            </div>
            {store.features.coupons && (
              <div className="flex items-end gap-2">
                <div className="flex-1"><Field label="Cupom"><Input autoCapitalize="characters" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} /></Field></div>
                <Button type="button" variant="secondary" className="min-h-11" disabled={!coupon.trim()} onClick={() => setAppliedCoupon(coupon.trim())}>Aplicar</Button>
              </div>
            )}
            {appliedCoupon && quote && quote.discount > 0 && <p className="text-sm font-medium text-success-700">Cupom {appliedCoupon} aplicado: −{money(quote.discount)}</p>}
          </section>

          <Field label="Observações do pedido"><Textarea maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: interfone quebrado, ligar ao chegar" /></Field>

          <section className="space-y-2">
            <h3 className={sectionTitle}>Resumo</h3>
            <dl aria-busy={quoting} className={cn('tabular space-y-1 rounded-card bg-stone-50 p-3 text-sm transition-opacity', quoting && quote && 'opacity-60')}>
              {quote ? <>
                <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(quote.subtotal)}</dd></div>
                {quote.discount > 0 && <div className="flex justify-between text-success-700"><dt>Desconto</dt><dd>- {money(quote.discount)}</dd></div>}
                {fulfillment === 'delivery' && <div className="flex justify-between"><dt>Entrega</dt><dd>{quote.delivery_fee > 0 ? money(quote.delivery_fee) : 'Grátis'}</dd></div>}
                <div className="flex justify-between border-t border-line pt-1.5 text-base font-semibold"><dt>Total</dt><dd>{money(quote.total)}</dd></div>
              </> : quoteError ? (
                <p className="flex items-start gap-2 font-medium text-warning-800"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{quoteError}</p>
              ) : <p className="text-stone-500">Calculando o total…</p>}
            </dl>
            {couponFailed && <button type="button" className="text-sm font-medium underline" onClick={() => { setAppliedCoupon(''); setCoupon('') }}>Remover cupom</button>}
            {quoteError && /mínimo/i.test(quoteError) && <button type="button" className="text-sm font-medium underline" onClick={onClose}>Adicionar mais itens</button>}
          </section>
          <p className="text-center text-xs text-stone-500">Seu nome, WhatsApp e endereço são usados pelo estabelecimento apenas para preparar e entregar este pedido. Ao registrar, você concorda com os <a href="/termos" target="_blank" rel="noopener" className="underline">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener" className="underline">Política de Privacidade</a>.</p>
        </form>
      )}
    </Modal>
  )
}
