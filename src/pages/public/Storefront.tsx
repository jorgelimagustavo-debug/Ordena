import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Clock, MapPin, MessageCircle, Minus, Plus, Search, ShoppingBag, Trash2 } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { errorMessage } from '@/lib/errors'
import { FULFILLMENT, money, PAYMENT_METHODS, phoneMask } from '@/lib/format'
import { isValidBrWhatsapp, whatsappUrl } from '@/lib/whatsapp'
import { Button, cn, Field, Input, Modal, Select, Spinner, Textarea } from '@/components/ui'
import { Logo, PoweredBy } from '@/components/Logo'
import { LegalLinks } from '@/components/LegalLinks'

interface Addon { id: string; name: string; price: number }
interface AddonGroup { id: string; name: string; min_select: number; max_select: number; addons: Addon[] }
interface Product { id: string; category_id: string | null; name: string; description: string | null; price: number; final_price: number;
  image_path: string | null; is_featured: boolean; out_of_stock: boolean; addon_groups: AddonGroup[] }
interface Combo { id: string; name: string; description: string | null; price: number; image_path: string | null; items: { name: string; quantity: number }[] | null }
interface Zone { id: string; name: string; fee: number; min_order_value: number; estimated_minutes: number | null }
interface Store {
  tenant: { id: string; slug: string; name: string; whatsapp_enabled: boolean; is_test: boolean }
  settings: { description: string | null; logo_path: string | null; cover_path: string | null; primary_color: string; address_line: string | null
    neighborhood: string | null; city: string | null; accepts_delivery: boolean; accepts_pickup: boolean; min_order_value: number
    default_delivery_fee: number; estimated_minutes: number; payment_methods: string[] }
  is_open: boolean
  features: { coupons: boolean; combos: boolean; promotions: boolean }
  categories: { id: string; name: string }[]
  products: Product[]
  combos: Combo[]
  delivery_zones: Zone[]
}
interface CartLine { key: string; product_id?: string; combo_id?: string; name: string; unit: number; quantity: number; addon_ids: string[]; addon_names: string[]; notes: string }
interface Quote { subtotal: number; delivery_fee: number; discount: number; total: number }

const cartKey = (slug: string) => `ordena:cart:${slug}`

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

  useEffect(() => {
    supabase.rpc('get_storefront', { p_slug: slug }).then(({ data }) => {
      // loja criada pelo assistente e ainda não publicada: só o nome, sem cardápio nem pedidos
      const d = data as (Store & { preparing?: undefined }) | { preparing: true; tenant: { name: string } } | null
      if (d?.preparing) { setPreparing(d.tenant.name); setStore(null); return }
      setPreparing(null); setStore((d as Store) ?? null)
    })
  }, [slug])
  useEffect(() => { localStorage.setItem(cartKey(slug), JSON.stringify(cart)) }, [cart, slug])

  const filtered = useMemo(() => {
    if (!store) return []
    const term = q.trim().toLowerCase()
    return store.products.filter((p) => !term || p.name.toLowerCase().includes(term) || p.description?.toLowerCase().includes(term))
  }, [store, q])

  if (store === undefined) return <Spinner />
  if (preparing !== null) return (
    <div className="mx-auto max-w-md p-10 text-center">
      <Logo className="mb-8" />
      <p className="text-lg font-semibold">{preparing}</p>
      <p className="mt-2 text-sm text-stone-600">Esta loja está em preparação e ainda não recebe pedidos. Volte em breve!</p>
      <Link to="/" className="mt-6 inline-block text-sm underline">Conheça a ORDENA</Link>
    </div>
  )
  if (store === null) return (
    <div className="mx-auto max-w-md p-10 text-center">
      <Logo className="mb-8" />
      <p className="text-lg font-semibold">Loja não encontrada ou indisponível</p>
      <p className="mt-2 text-sm text-stone-600">Verifique o endereço ou fale com o estabelecimento.</p>
      <Link to="/" className="mt-6 inline-block text-sm underline">Ir para a página inicial da ORDENA</Link>
    </div>
  )

  const color = store.settings.primary_color
  const count = cart.reduce((s, l) => s + l.quantity, 0)
  const subtotal = cart.reduce((s, l) => s + l.unit * l.quantity, 0)
  const cover = publicAssetUrl(store.settings.cover_path)
  const logo = publicAssetUrl(store.settings.logo_path)
  const byCat = [
    ...store.categories.map((c) => ({ id: c.id, name: c.name, items: filtered.filter((p) => p.category_id === c.id) })),
    { id: 'outros', name: 'Outros', items: filtered.filter((p) => !p.category_id || !store.categories.some((c) => c.id === p.category_id)) },
  ].filter((g) => g.items.length > 0)

  function addLine(l: Omit<CartLine, 'key'>) {
    const key = [l.product_id ?? l.combo_id, ...l.addon_ids.slice().sort(), l.notes].join('|')
    setCart((c) => {
      const found = c.find((x) => x.key === key)
      return found ? c.map((x) => (x.key === key ? { ...x, quantity: Math.min(99, x.quantity + l.quantity) } : x)) : [...c, { ...l, key }]
    })
  }

  return (
    <div className="min-h-dvh bg-stone-50 pb-28" style={{ ['--store' as string]: color }}>
      {store.tenant.is_test && <div className="bg-violet-600 px-4 py-1.5 text-center text-xs font-medium text-white">Loja de teste — pedidos não são reais</div>}
      <header className="relative">
        <div className="h-36 bg-stone-300 sm:h-52" style={{ backgroundColor: color, backgroundImage: cover ? `url(${cover})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center' }} />
        <div className="mx-auto -mt-10 max-w-3xl px-4">
          <div className="flex items-end gap-4">
            <div className="size-20 shrink-0 overflow-hidden rounded-2xl border-4 border-white bg-white shadow">
              {logo ? <img src={logo} alt={`Logo ${store.tenant.name}`} className="size-full object-cover" />
                : <div className="flex size-full items-center justify-center text-2xl font-bold text-white" style={{ backgroundColor: color }}>{store.tenant.name[0]}</div>}
            </div>
            <div className="pb-1">
              <h1 className="text-xl font-semibold">{store.tenant.name}</h1>
              <p className={cn('text-sm font-medium', store.is_open ? 'text-emerald-700' : 'text-red-600')}>{store.is_open ? 'Aberto agora' : 'Fechado no momento'}</p>
            </div>
          </div>
          {store.settings.description && <p className="mt-3 text-sm text-stone-600">{store.settings.description}</p>}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
            <span className="flex items-center gap-1"><Clock className="size-3.5" />~{store.settings.estimated_minutes} min</span>
            {store.settings.address_line && <span className="flex items-center gap-1"><MapPin className="size-3.5" />{[store.settings.address_line, store.settings.neighborhood, store.settings.city].filter(Boolean).join(', ')}</span>}
            {store.settings.min_order_value > 0 && <span>Pedido mínimo {money(store.settings.min_order_value)}</span>}
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-20 mt-4 border-b border-stone-200 bg-stone-50/95 backdrop-blur">
        <div className="mx-auto max-w-3xl px-4 py-2">
          <label className="relative block">
            <span className="sr-only">Buscar no cardápio</span>
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-stone-400" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar no cardápio" className="pl-9" />
          </label>
          <nav aria-label="Categorias" className="mt-2 flex gap-2 overflow-x-auto pb-1 text-sm">
            {byCat.map((g) => <a key={g.id} href={`#cat-${g.id}`} className="shrink-0 rounded-full border border-stone-300 bg-white px-3 py-1">{g.name}</a>)}
          </nav>
        </div>
      </div>

      <main className="mx-auto max-w-3xl space-y-8 px-4 pt-4">
        {store.combos.length > 0 && !q && (
          <section>
            <h2 className="mb-3 text-lg font-semibold">Combos</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {store.combos.map((c) => (
                <button key={c.id} onClick={() => addLine({ combo_id: c.id, name: c.name, unit: c.price, quantity: 1, addon_ids: [], addon_names: [], notes: '' })}
                  disabled={!store.is_open} className="rounded-xl border border-stone-200 bg-white p-4 text-left disabled:opacity-60">
                  <p className="font-medium">{c.name}</p>
                  <p className="text-xs text-stone-500">{c.items?.map((i) => `${i.quantity}x ${i.name}`).join(' + ')}</p>
                  <p className="tabular mt-2 font-semibold">{money(c.price)}</p>
                </button>
              ))}
            </div>
          </section>
        )}
        {byCat.map((g) => (
          <section key={g.id} id={`cat-${g.id}`} className="scroll-mt-28">
            <h2 className="mb-3 text-lg font-semibold">{g.name}</h2>
            <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
              {g.items.map((p) => (
                <li key={p.id}>
                  <button onClick={() => setSelected(p)} disabled={p.out_of_stock}
                    className="flex w-full gap-3 p-4 text-left hover:bg-stone-50 disabled:opacity-50">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{p.name}</p>
                      {p.description && <p className="mt-0.5 line-clamp-2 text-sm text-stone-500">{p.description}</p>}
                      <p className="tabular mt-2 text-sm font-semibold">
                        {p.final_price < p.price && <span className="mr-2 font-normal text-stone-400 line-through">{money(p.price)}</span>}
                        {money(p.final_price)}
                        {p.out_of_stock && <span className="ml-2 text-xs font-normal text-red-600">Esgotado</span>}
                      </p>
                    </div>
                    {p.image_path && <img src={publicAssetUrl(p.image_path)!} alt="" loading="lazy" className="size-20 shrink-0 rounded-lg object-cover" />}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {byCat.length === 0 && <p className="py-10 text-center text-sm text-stone-500">Nenhum item encontrado.</p>}
        <footer className="flex flex-col items-center gap-2 pt-4 pb-6"><PoweredBy /><LegalLinks /></footer>
      </main>

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 p-3">
          <button onClick={() => setCartOpen(true)} style={{ backgroundColor: color }}
            className="mx-auto flex w-full max-w-3xl items-center justify-between rounded-xl px-5 py-3.5 font-medium text-white shadow-lg">
            <span className="flex items-center gap-2"><ShoppingBag className="size-5" /> Ver sacola ({count})</span>
            <span className="tabular">{money(subtotal)}</span>
          </button>
        </div>
      )}

      {selected && <ProductModal product={selected} open={store.is_open} onClose={() => setSelected(null)}
        onAdd={(l) => { addLine(l); setSelected(null) }} />}
      {cartOpen && <Checkout store={store} cart={cart} setCart={setCart} onClose={() => setCartOpen(false)} />}
    </div>
  )
}

function ProductModal({ product, open, onClose, onAdd }: { product: Product; open: boolean; onClose: () => void; onAdd: (l: Omit<CartLine, 'key'>) => void }) {
  const [qty, setQty] = useState(1)
  const [chosen, setChosen] = useState<Record<string, string[]>>({})
  const [notes, setNotes] = useState('')
  const all = product.addon_groups.flatMap((g) => g.addons)
  const ids = Object.values(chosen).flat()
  const addonsTotal = all.filter((a) => ids.includes(a.id)).reduce((s, a) => s + a.price, 0)
  const invalid = product.addon_groups.find((g) => (chosen[g.id]?.length ?? 0) < g.min_select)

  function toggle(g: AddonGroup, id: string) {
    setChosen((c) => {
      const cur = c[g.id] ?? []
      if (cur.includes(id)) return { ...c, [g.id]: cur.filter((x) => x !== id) }
      if (g.max_select === 1) return { ...c, [g.id]: [id] }
      if (cur.length >= g.max_select) return c
      return { ...c, [g.id]: [...cur, id] }
    })
  }

  return (
    <Modal open onClose={onClose} title={product.name}
      footer={<>
        <div className="mr-auto flex items-center gap-2">
          <button aria-label="Diminuir" onClick={() => setQty(Math.max(1, qty - 1))} className="rounded-lg border p-2"><Minus className="size-4" /></button>
          <span className="tabular w-6 text-center">{qty}</span>
          <button aria-label="Aumentar" onClick={() => setQty(Math.min(99, qty + 1))} className="rounded-lg border p-2"><Plus className="size-4" /></button>
        </div>
        <Button disabled={!open || !!invalid} onClick={() => onAdd({ product_id: product.id, name: product.name, unit: product.final_price + addonsTotal,
          quantity: qty, addon_ids: ids, addon_names: all.filter((a) => ids.includes(a.id)).map((a) => a.name), notes: notes.trim() })}>
          {open ? `Adicionar ${money((product.final_price + addonsTotal) * qty)}` : 'Loja fechada'}
        </Button>
      </>}>
      {product.image_path && <img src={publicAssetUrl(product.image_path)!} alt="" className="max-h-56 w-full rounded-lg object-cover" />}
      {product.description && <p className="text-sm text-stone-600">{product.description}</p>}
      {product.addon_groups.map((g) => (
        <fieldset key={g.id}>
          <legend className="flex w-full justify-between text-sm font-semibold">
            <span>{g.name}</span>
            <span className="text-xs font-normal text-stone-500">{g.min_select > 0 ? `Obrigatório · ` : ''}até {g.max_select}</span>
          </legend>
          <div className="mt-2 divide-y divide-stone-100 rounded-lg border border-stone-200">
            {g.addons.map((a) => (
              <label key={a.id} className="flex cursor-pointer items-center justify-between px-3 py-2.5 text-sm">
                <span>{a.name}{a.price > 0 && <span className="ml-2 text-stone-500">+ {money(a.price)}</span>}</span>
                <input type={g.max_select === 1 ? 'radio' : 'checkbox'} name={g.id} className="accent-stone-900"
                  checked={chosen[g.id]?.includes(a.id) ?? false} onChange={() => toggle(g, a.id)} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Field label="Observações"><Textarea maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: sem cebola" /></Field>
    </Modal>
  )
}

function Checkout({ store, cart, setCart, onClose }: { store: Store; cart: CartLine[]; setCart: (c: CartLine[]) => void; onClose: () => void }) {
  const s = store.settings
  const [fulfillment, setFulfillment] = useState<'delivery' | 'pickup'>(s.accepts_delivery ? 'delivery' : 'pickup')
  const [name, setName] = useState(() => localStorage.getItem('ordena:name') ?? '')
  const [phone, setPhone] = useState(() => localStorage.getItem('ordena:phone') ?? '')
  const [address, setAddress] = useState({ street: '', number: '', complement: '', neighborhood: '', reference: '' })
  const [zone, setZone] = useState('')
  const [payment, setPayment] = useState(s.payment_methods[0] ?? 'pix')
  const [changeFor, setChangeFor] = useState('')
  const [coupon, setCoupon] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState('')
  const [notes, setNotes] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState<{ number: number; token: string; url: string | null } | null>(null)

  const items = cart.map((l) => ({ product_id: l.product_id, combo_id: l.combo_id, quantity: l.quantity, addon_ids: l.addon_ids, notes: l.notes }))
  const itemsKey = JSON.stringify(items)

  useEffect(() => {
    if (cart.length === 0) return
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('quote_order', { p_slug: store.tenant.slug, p_items: items, p_fulfillment: fulfillment,
        p_zone_id: zone || null, p_coupon_code: appliedCoupon || null })
      if (error) { setQuote(null); setQuoteError(errorMessage(error)) } else { setQuote(data as Quote); setQuoteError('') }
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, fulfillment, zone, appliedCoupon, store.tenant.slug])

  async function submit(e: FormEvent) {
    e.preventDefault(); setError(''); setSending(true)
    localStorage.setItem('ordena:name', name); localStorage.setItem('ordena:phone', phone)
    const { data, error } = await supabase.rpc('place_order', {
      p_slug: store.tenant.slug, p_customer_name: name, p_customer_phone: phone, p_fulfillment: fulfillment, p_payment_method: payment,
      p_items: items, p_address: fulfillment === 'delivery' ? address : null, p_zone_id: zone || null,
      p_change_for: payment === 'cash' && changeFor ? Number(changeFor.replace(',', '.')) : null, p_notes: notes || null,
      p_coupon_code: appliedCoupon || null,
    })
    setSending(false)
    if (error) return setError(errorMessage(error))
    const r = data as { number: number; public_token: string; whatsapp_number: string | null; whatsapp_message: string | null }
    // O pedido JÁ está gravado no banco (fonte da verdade). O WhatsApp só encaminha a mensagem à loja.
    const url = r.whatsapp_number && r.whatsapp_message && isValidBrWhatsapp(r.whatsapp_number)
      ? whatsappUrl(r.whatsapp_number, r.whatsapp_message) : null
    setCart([])
    setDone({ number: r.number, token: r.public_token, url })
  }

  if (done) return (
    <Modal open onClose={onClose} title={`Pedido #${done.number} registrado`}>
      <p className="text-sm text-stone-700">Seu pedido foi registrado e está <strong>aguardando confirmação</strong> do estabelecimento.</p>
      {done.url && <>
        <a href={done.url} target="_blank" rel="noopener noreferrer"
          onClick={() => { void supabase.rpc('mark_whatsapp_opened', { p_token: done.token }) }}
          className="flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 text-center font-medium text-white hover:bg-emerald-700">
          <MessageCircle className="size-5" aria-hidden />Enviar pedido no WhatsApp da loja
        </a>
        <p className="text-center text-xs text-stone-500">Abre o WhatsApp com o resumo do pedido pronto para enviar.</p>
      </>}
      <Link to={`/pedido/${done.token}`} className="block text-center text-sm underline">Acompanhar pedido</Link>
    </Modal>
  )

  return (
    <Modal open onClose={onClose} title="Sua sacola" wide>
      <ul className="divide-y divide-stone-100">
        {cart.map((l) => (
          <li key={l.key} className="flex items-start gap-3 py-2.5 text-sm">
            <div className="flex-1">
              <p className="font-medium">{l.quantity}x {l.name}</p>
              {l.addon_names.length > 0 && <p className="text-xs text-stone-500">+ {l.addon_names.join(', ')}</p>}
              {l.notes && <p className="text-xs text-stone-500">Obs: {l.notes}</p>}
            </div>
            <div className="flex items-center gap-1">
              <button aria-label="Diminuir" className="rounded border p-1" onClick={() => setCart(cart.map((x) => x.key === l.key ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x))}><Minus className="size-3" /></button>
              <button aria-label="Aumentar" className="rounded border p-1" onClick={() => setCart(cart.map((x) => x.key === l.key ? { ...x, quantity: Math.min(99, x.quantity + 1) } : x))}><Plus className="size-3" /></button>
              <button aria-label="Remover" className="rounded p-1 text-red-600" onClick={() => setCart(cart.filter((x) => x.key !== l.key))}><Trash2 className="size-4" /></button>
            </div>
            <span className="tabular w-20 text-right">{money(l.unit * l.quantity)}</span>
          </li>
        ))}
      </ul>
      {cart.length === 0 ? <p className="text-sm text-stone-500">Sua sacola está vazia.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de entrega">
            {(['delivery', 'pickup'] as const).filter((f) => (f === 'delivery' ? s.accepts_delivery : s.accepts_pickup)).map((f) => (
              <button type="button" key={f} role="radio" aria-checked={fulfillment === f} onClick={() => setFulfillment(f)}
                className={cn('rounded-lg border px-3 py-2 text-sm font-medium', fulfillment === f ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300')}>
                {FULFILLMENT[f]}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Seu nome"><Input required minLength={2} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="WhatsApp"><Input required inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(phoneMask(e.target.value))} placeholder="(00) 00000-0000" /></Field>
          </div>
          {fulfillment === 'delivery' && (
            <div className="grid gap-3 sm:grid-cols-6">
              {store.delivery_zones.length > 0 && (
                <div className="sm:col-span-6"><Field label="Região de entrega">
                  <Select required value={zone} onChange={(e) => setZone(e.target.value)}>
                    <option value="">Selecione…</option>
                    {store.delivery_zones.map((z) => <option key={z.id} value={z.id}>{z.name} — {money(z.fee)}</option>)}
                  </Select></Field></div>
              )}
              <div className="sm:col-span-4"><Field label="Rua"><Input required autoComplete="address-line1" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} /></Field></div>
              <div className="sm:col-span-2"><Field label="Número"><Input value={address.number} onChange={(e) => setAddress({ ...address, number: e.target.value })} /></Field></div>
              <div className="sm:col-span-3"><Field label="Bairro"><Input value={address.neighborhood} onChange={(e) => setAddress({ ...address, neighborhood: e.target.value })} /></Field></div>
              <div className="sm:col-span-3"><Field label="Complemento"><Input value={address.complement} onChange={(e) => setAddress({ ...address, complement: e.target.value })} /></Field></div>
              <div className="sm:col-span-6"><Field label="Ponto de referência"><Input value={address.reference} onChange={(e) => setAddress({ ...address, reference: e.target.value })} /></Field></div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Pagamento na entrega/retirada">
              <Select value={payment} onChange={(e) => setPayment(e.target.value)}>
                {s.payment_methods.map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m] ?? m}</option>)}
              </Select>
            </Field>
            {payment === 'cash' && <Field label="Troco para"><Input inputMode="decimal" value={changeFor} onChange={(e) => setChangeFor(e.target.value)} placeholder="Ex.: 100" /></Field>}
          </div>
          {store.features.coupons && (
            <div className="flex items-end gap-2">
              <div className="flex-1"><Field label="Cupom"><Input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} /></Field></div>
              <Button type="button" variant="secondary" onClick={() => setAppliedCoupon(coupon.trim())}>Aplicar</Button>
            </div>
          )}
          <Field label="Observações do pedido"><Textarea maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

          <dl className="tabular space-y-1 rounded-lg bg-stone-50 p-3 text-sm">
            {quote ? <>
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(quote.subtotal)}</dd></div>
              {quote.discount > 0 && <div className="flex justify-between text-emerald-700"><dt>Desconto</dt><dd>- {money(quote.discount)}</dd></div>}
              {fulfillment === 'delivery' && <div className="flex justify-between"><dt>Entrega</dt><dd>{money(quote.delivery_fee)}</dd></div>}
              <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd>{money(quote.total)}</dd></div>
            </> : <p className="text-stone-500">{quoteError || 'Calculando…'}</p>}
          </dl>
          {quoteError && quote === null && appliedCoupon && <button type="button" className="text-xs underline" onClick={() => { setAppliedCoupon(''); setCoupon('') }}>Remover cupom</button>}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {!store.is_open && <p className="text-sm text-red-600">A loja está fechada no momento.</p>}
          <Button type="submit" loading={sending} disabled={!store.is_open || !quote} className="w-full py-3">
            Registrar pedido
          </Button>
          <p className="text-center text-xs text-stone-500">Seu nome, WhatsApp e endereço são usados pelo estabelecimento apenas para preparar e entregar este pedido. Ao registrar, você concorda com os <a href="/termos" target="_blank" rel="noopener" className="underline">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener" className="underline">Política de Privacidade</a>.</p>
        </form>
      )}
    </Modal>
  )
}
