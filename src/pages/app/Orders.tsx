import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, FULFILLMENT, money, ORDER_STATUS, PAYMENT_METHODS } from '@/lib/format'
import { Badge, Button, cn, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { isValidWhatsapp, noticesFor, statusMessage, STATUS_NOTICES, whatsappDigits, whatsappUrl } from '@/lib/whatsapp'
import { MessageCircle, Printer } from 'lucide-react'
import { loadAddonGroups, markPrinted, preparePrintFrame, printedIds, printHtml, usePrintSettings } from '@/lib/printing'
import { PAPERS, shouldAutoPrint, ticketHtml } from '@/lib/ticket'

interface Order { id: string; number: number; customer_name: string; customer_phone: string; fulfillment: string; address: Record<string, string> | null
  subtotal: number; discount: number; delivery_fee: number; total: number; payment_method: string; payment_status: string; change_for: number | null
  status: string; notes: string | null; created_at: string; coupon_code: string | null; whatsapp_opened_at: string | null; source: string
  order_items: { id: string; name: string; quantity: number; total: number; addons: { id?: string; name: string }[]; notes: string | null }[] }

const NEXT: Record<string, { to: string; label: string }[]> = {
  pending: [{ to: 'confirmed', label: 'Confirmar pedido' }],
  confirmed: [{ to: 'preparing', label: 'Iniciar preparo' }, { to: 'ready', label: 'Marcar pronto' }],
  preparing: [{ to: 'ready', label: 'Marcar pronto' }],
  ready: [{ to: 'out_for_delivery', label: 'Saiu para entrega' }, { to: 'delivered', label: 'Concluir' }],
  out_for_delivery: [{ to: 'delivered', label: 'Entregue' }],
}

export default function Orders() {
  return <FeatureGate feature="order_management" permission="orders.view"><OrdersInner /></FeatureGate>
}

function OrdersInner() {
  const t = useTenant()
  const run = useAction()
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const [sel, setSel] = useState<Order | null>(null)
  const [cancelling, setCancelling] = useState<Order | null>(null)
  const [reason, setReason] = useState('')
  const [manual, setManual] = useState(false)
  const print = usePrintSettings(t.tenant.tenant_id)
  const [printed, setPrinted] = useState<string[]>(() => printedIds(t.tenant.tenant_id))
  const statuses = tab === 'open' ? ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery'] : ['delivered', 'cancelled']
  const { data, loading, reload } = useData<Order[]>(() => supabase.from('orders')
    .select('*, order_items(id, name, quantity, total, addons, notes)').eq('tenant_id', t.tenant.tenant_id)
    .in('status', statuses).order('created_at', { ascending: tab === 'open' }).limit(tab === 'open' ? 200 : 100),
    [t.tenant.tenant_id, tab])

  // Realtime: RLS garante que só chegam eventos do próprio estabelecimento
  useEffect(() => {
    const ch = supabase.channel(`orders-${t.tenant.tenant_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, (p) => {
        if (p.eventType === 'INSERT') { try { new Audio('data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQQAAAAAAP8A').play() } catch { /* sem áudio */ } }
        reload()
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [t.tenant.tenant_id, reload])

  const grouped = useMemo(() => statuses.map((s) => ({ s, items: (data ?? []).filter((o) => o.status === s) })), [data, statuses])

  /** Imprime a comanda. O iframe é criado já no clique (gesto do usuário); os nomes dos grupos de adicionais
   *  são buscados em paralelo e a caixa de impressão abre em seguida. */
  async function printOrder(o: Order, frame = preparePrintFrame(), groups = loadAddonGroups(t.tenant.tenant_id, o.order_items.flatMap((i) => (i.addons ?? []).map((a) => a.id ?? '')))) {
    const reprint = printed.includes(o.id)
    const html = ticketHtml(o, { storeName: t.tenant.name, paper: print.settings.paper, copies: print.settings.copies, reprint, addonGroups: await groups })
    if (printHtml(html, { kind: 'order', number: o.number, paper: print.settings.paper, copies: print.settings.copies, reprint }, frame)) {
      markPrinted(t.tenant.tenant_id, o.id); setPrinted(printedIds(t.tenant.tenant_id))
    }
  }

  async function move(o: Order, to: string, note?: string) {
    // impressão automática na confirmação: prepara no clique e imprime só depois que o servidor confirmar
    const auto = shouldAutoPrint(print.settings, o.status, to)
    const frame = auto ? preparePrintFrame() : null
    const groups = auto ? loadAddonGroups(t.tenant.tenant_id, o.order_items.flatMap((i) => (i.addons ?? []).map((a) => a.id ?? ''))) : null
    const ok = await run(() => supabase.rpc('update_order_status', { p_order: o.id, p_status: to, p_note: note ?? null }),
      auto ? 'Pedido confirmado. Comanda enviada para impressão.' : 'Status atualizado')
    if (ok !== undefined) {
      if (frame && groups) await printOrder({ ...o, status: to }, frame, groups)
      setSel(null); reload()
    } else frame?.remove()
  }
  async function pay(o: Order, status: 'paid' | 'refunded') {
    await run(() => supabase.rpc('set_order_payment', { p_order: o.id, p_status: status }), status === 'paid' ? 'Pagamento confirmado' : 'Estorno registrado')
    setSel(null); reload()
  }

  return (
    <div>
      <PageHeader title="Pedidos" subtitle="Atualiza em tempo real"
        actions={<>
          <div className="inline-flex rounded-lg border border-stone-300 bg-white p-1 text-sm">
            {(['open', 'done'] as const).map((k) => <button key={k} onClick={() => setTab(k)} className={cn('rounded-md px-3 py-1', tab === k ? 'bg-stone-900 text-white' : '')}>{k === 'open' ? 'Em andamento' : 'Finalizados'}</button>)}
          </div>
          {t.can('orders.create') && <Button onClick={() => setManual(true)}>Novo pedido</Button>}
        </>} />
      {loading ? <Spinner /> : (data?.length ?? 0) === 0 ? <Empty title="Nenhum pedido aqui">Pedidos feitos na sua loja aparecem automaticamente.</Empty> : (
        <div className={cn('grid gap-4', tab === 'open' ? 'lg:grid-cols-3 xl:grid-cols-5' : '')}>
          {grouped.filter((g) => tab === 'done' || g.items.length > 0 || g.s === 'pending').map((g) => (
            <section key={g.s} aria-label={ORDER_STATUS[g.s].label}>
              <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-stone-700">{ORDER_STATUS[g.s].label}<Badge>{g.items.length}</Badge></h2>
              <ul className="space-y-2">
                {g.items.map((o) => (
                  <li key={o.id}>
                    <button onClick={() => setSel(o)} className="w-full rounded-xl border border-stone-200 bg-white p-3 text-left hover:border-stone-400">
                      <div className="flex items-center justify-between"><span className="font-semibold">#{o.number}</span><span className="tabular text-sm">{money(o.total)}</span></div>
                      <p className="truncate text-sm text-stone-600">{o.customer_name}</p>
                      <div className="mt-1 flex flex-wrap gap-1"><Badge>{FULFILLMENT[o.fulfillment]}</Badge>
                        {o.payment_status === 'paid' ? <Badge tone="green">pago</Badge> : <Badge tone="amber">a receber</Badge>}</div>
                      <p className="mt-1 text-xs text-stone-500">{dateTime(o.created_at)}</p>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {sel && (
        <Modal open onClose={() => setSel(null)} title={`Pedido #${sel.number}`} wide
          footer={<>
            <Button variant="secondary" className="mr-auto" onClick={() => void printOrder(sel)}>
              <Printer className="size-4" aria-hidden />{printed.includes(sel.id) ? 'Reimprimir' : 'Imprimir'}</Button>
            {!['delivered', 'cancelled'].includes(sel.status) && t.hasPermission('orders.cancel') &&
              <Button variant="danger" onClick={() => { setCancelling(sel); setSel(null) }}>Cancelar</Button>}
            {sel.payment_status !== 'paid' && sel.status !== 'cancelled' && t.hasPermission('orders.confirm') &&
              <Button variant="secondary" onClick={() => pay(sel, 'paid')}>Confirmar pagamento</Button>}
            {sel.payment_status === 'paid' && t.hasPermission('orders.cancel') &&
              <Button variant="secondary" onClick={() => pay(sel, 'refunded')}>Registrar estorno</Button>}
            {(NEXT[sel.status] ?? []).filter((n) => n.to !== 'out_for_delivery' || sel.fulfillment === 'delivery')
              .filter((n) => !(n.to === 'delivered' && sel.status === 'ready' && sel.fulfillment === 'delivery'))
              .map((n) => <Button key={n.to} onClick={() => move(sel, n.to)}>{n.label}</Button>)}
          </>}>
          <div className="flex flex-wrap gap-2"><Badge tone={ORDER_STATUS[sel.status].tone}>{ORDER_STATUS[sel.status].label}</Badge>
            <Badge>{FULFILLMENT[sel.fulfillment]}</Badge>{sel.source === 'manual' && <Badge>lançado no balcão</Badge>}
            {sel.whatsapp_opened_at && <Badge tone="green">cliente abriu o WhatsApp</Badge>}
            {printed.includes(sel.id) && <Badge>comanda impressa</Badge>}</div>
          {sel.status === 'pending' && (
            <p className="flex items-center gap-1.5 text-xs text-stone-600"><Printer className="size-3.5 shrink-0" aria-hidden />
              {print.settings.auto_print_on_confirm
                ? `Ao confirmar, a comanda é impressa automaticamente (${PAPERS.find((p) => p.value === print.settings.paper)?.label.replace(' (padrão)', '')}).`
                : 'Impressão automática desligada: use "Imprimir" quando quiser.'}</p>
          )}
          {sel.status !== 'cancelled' && isValidWhatsapp(sel.customer_phone) && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
              <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-emerald-800"><MessageCircle className="size-3.5" aria-hidden />Avisar o cliente no WhatsApp</p>
              <div className="flex flex-wrap gap-2">
                {noticesFor(sel.fulfillment).map((k) => (
                  <a key={k} href={whatsappUrl(sel.customer_phone, statusMessage(k, sel.customer_name, sel.number, t.tenant.name))} target="_blank" rel="noopener noreferrer"
                    className="rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100">{STATUS_NOTICES[k]}</a>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="text-sm">
              <p className="font-medium">{sel.customer_name}</p>
              {sel.customer_phone && (isValidWhatsapp(sel.customer_phone)
                ? <a className="text-stone-600 underline" href={whatsappUrl(sel.customer_phone, '')} target="_blank" rel="noopener noreferrer">+{whatsappDigits(sel.customer_phone)}</a>
                : <span className="text-stone-600">+{sel.customer_phone}</span>)}
              {sel.address && <p className="mt-2 text-stone-700">{[sel.address.street, sel.address.number, sel.address.complement, sel.address.neighborhood].filter(Boolean).join(', ')}
                {sel.address.reference && <span className="block text-xs text-stone-500">Ref.: {sel.address.reference}</span>}</p>}
              <p className="mt-2">Pagamento: {PAYMENT_METHODS[sel.payment_method] ?? sel.payment_method}{sel.change_for ? ` (troco p/ ${money(sel.change_for)})` : ''}</p>
              {sel.notes && <p className="mt-2 rounded bg-amber-50 p-2">Obs.: {sel.notes}</p>}
            </div>
            <div>
              <ul className="divide-y divide-stone-100 text-sm">
                {sel.order_items.map((i) => (
                  <li key={i.id} className="flex justify-between py-1.5"><span>{i.quantity}x {i.name}
                    {i.addons?.length > 0 && <span className="block text-xs text-stone-500">+ {i.addons.map((a) => a.name).join(', ')}</span>}
                    {i.notes && <span className="block text-xs text-stone-500">Obs.: {i.notes}</span>}</span>
                    <span className="tabular">{money(i.total)}</span></li>
                ))}
              </ul>
              <dl className="tabular mt-2 space-y-0.5 border-t border-stone-200 pt-2 text-sm">
                <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(sel.subtotal)}</dd></div>
                {Number(sel.discount) > 0 && <div className="flex justify-between"><dt>Desconto {sel.coupon_code && `(${sel.coupon_code})`}</dt><dd>- {money(sel.discount)}</dd></div>}
                {sel.fulfillment === 'delivery' && <div className="flex justify-between"><dt>Entrega</dt><dd>{money(sel.delivery_fee)}</dd></div>}
                <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(sel.total)}</dd></div>
              </dl>
            </div>
          </div>
        </Modal>
      )}

      {cancelling && (
        <Modal open onClose={() => setCancelling(null)} title={`Cancelar pedido #${cancelling.number}?`}
          footer={<><Button variant="secondary" onClick={() => setCancelling(null)}>Voltar</Button>
            <Button variant="danger" disabled={reason.trim().length < 3} onClick={async () => { await move(cancelling, 'cancelled', reason); setCancelling(null); setReason('') }}>Cancelar pedido</Button></>}>
          <Field label="Motivo do cancelamento"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
      {manual && <ManualOrder onClose={() => setManual(false)} onDone={() => { setManual(false); reload() }} />}
    </div>
  )
}

function ManualOrder({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTenant()
  const run = useAction()
  const { data: products } = useData<{ id: string; name: string; price: number }[]>(() =>
    supabase.from('products').select('id, name, price').eq('tenant_id', t.tenant.tenant_id).eq('is_active', true).order('name'), [t.tenant.tenant_id])
  const [lines, setLines] = useState<{ product_id: string; quantity: number }[]>([])
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [fulfillment, setFulfillment] = useState('pickup')
  const [street, setStreet] = useState('')
  const [payment, setPayment] = useState('cash')
  const [pick, setPick] = useState('')

  async function save() {
    const r = await run(() => supabase.rpc('create_manual_order', { p_tenant: t.tenant.tenant_id, p_customer_name: name, p_customer_phone: phone,
      p_fulfillment: fulfillment, p_payment_method: payment, p_items: lines, p_address: fulfillment === 'delivery' ? { street } : null }), 'Pedido lançado')
    if (r) onDone()
  }
  return (
    <Modal open onClose={onClose} title="Novo pedido (balcão/telefone)" footer={<Button onClick={save} disabled={!lines.length}>Lançar pedido</Button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cliente"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Telefone"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Tipo"><Select value={fulfillment} onChange={(e) => setFulfillment(e.target.value)}>
          <option value="pickup">Retirada</option><option value="delivery">Entrega</option><option value="dine_in">No local</option></Select></Field>
        <Field label="Pagamento"><Select value={payment} onChange={(e) => setPayment(e.target.value)}>
          {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
      </div>
      {fulfillment === 'delivery' && <Field label="Endereço"><Input value={street} onChange={(e) => setStreet(e.target.value)} /></Field>}
      <div className="flex gap-2">
        <Select value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Adicionar produto…</option>
          {products?.map((p) => <option key={p.id} value={p.id}>{p.name} — {money(p.price)}</option>)}</Select>
        <Button variant="secondary" disabled={!pick} onClick={() => { setLines([...lines, { product_id: pick, quantity: 1 }]); setPick('') }}>Adicionar</Button>
      </div>
      <ul className="text-sm">{lines.map((l, i) => (
        <li key={i} className="flex items-center justify-between py-1">{products?.find((p) => p.id === l.product_id)?.name}
          <Input type="number" min={1} max={99} className="w-20" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, quantity: Number(e.target.value) } : x))} /></li>))}
      </ul>
      <p className="text-xs text-stone-500">Os valores são calculados pelo servidor a partir do cardápio.</p>
    </Modal>
  )
}
