import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, ClipboardList, RefreshCw, RotateCcw, Smartphone, Store, Trash2, WifiOff } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { dateTime, FULFILLMENT, money, ORDER_STATUS } from '@/lib/format'
import { readDeviceOrders, removeDeviceOrder, reorderHref, type DeviceOrder } from '@/lib/deviceOrders'
import { cn } from '@/components/ui'
import { Eyebrow, NightButton, NightLink } from '@/components/discovery/night'
import { NightFooter, NightHeader, NightPage, Notice, useNightChrome } from '@/components/discovery/shell'

/*
 * Pedidos neste aparelho (/pedidos, Fase H.5).
 * A lista vem SÓ do armazenamento local do navegador (lib/deviceOrders), gravada quando o pedido é feito aqui.
 * O andamento e o valor atual vêm do servidor pelo mesmo acompanhamento público (get_order_public, só leitura).
 * Sem conexão, mostra o que foi salvo e avisa que o andamento não está atualizado. Nada é inventado.
 */

interface Live { number: number; status: string; total: number; fulfillment: string; tenant_name: string; tenant_slug: string }
type LiveState = { state: 'loading' } | { state: 'ok'; order: Live } | { state: 'missing' } | { state: 'error' }

const STATUS_STYLE: Record<string, string> = {
  pending: 'text-brand-400 bg-brand-400', delivered: 'text-success-400 bg-success-400', cancelled: 'text-danger-300 bg-danger-300',
}
const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false)

function statusLabel(o: Live) {
  if (o.status === 'delivered') return o.fulfillment === 'delivery' ? 'Entregue' : 'Retirado'
  if (o.status === 'ready' && o.fulfillment !== 'delivery') return 'Pronto para retirada'
  return ORDER_STATUS[o.status]?.label ?? o.status
}

function StatusLine({ live }: { live: LiveState }) {
  if (live.state === 'loading') return <span className="text-sm text-night-muted">Atualizando andamento…</span>
  if (live.state === 'missing') return <span className="text-sm text-night-muted">Pedido não encontrado na loja</span>
  if (live.state === 'error') return <span className="inline-flex items-center gap-1.5 text-sm text-night-muted"><WifiOff className="size-4" aria-hidden />Andamento não atualizado</span>
  const style = STATUS_STYLE[live.order.status] ?? 'text-info-300 bg-info-300'
  const [text, dot] = style.split(' ')
  return <span className={cn('inline-flex items-center gap-1.5 text-sm font-bold', text)}><span aria-hidden className={cn('size-2 rounded-full', dot)} />{statusLabel(live.order)}</span>
}

function OrderCard({ order, live, onRemove }: { order: DeviceOrder; live: LiveState; onRemove: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const name = live.state === 'ok' ? live.order.tenant_name : order.store_name
  const slug = live.state === 'ok' ? live.order.tenant_slug : order.store_slug
  const total = live.state === 'ok' ? Number(live.order.total) : order.total
  const fulfillment = live.state === 'ok' ? live.order.fulfillment : order.fulfillment
  return (
    <li className="min-w-0 overflow-hidden rounded-sheet border border-night-line bg-night-800">
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold text-night-text">{name}</p>
            <p className="tabular text-sm text-night-soft">Pedido nº {order.number} · {dateTime(order.placed_at)}</p>
          </div>
          <p className="tabular shrink-0 text-right text-lg font-extrabold text-night-text">{money(total)}
            <span className="block text-xs font-semibold text-night-muted">{FULFILLMENT[fulfillment] ?? fulfillment}</span></p>
        </div>
        <div className="mt-2" aria-live="polite"><StatusLine live={live} /></div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {live.state !== 'missing' && (
            <NightLink to={`/pedido/${order.token}`} variant="secondary" className="border-brand-600/60">
              Acompanhar pedido<ChevronRight className="size-4" aria-hidden />
            </NightLink>
          )}
          {/* com os itens guardados neste aparelho, "Pedir de novo" abre o cardápio já com o resumo do pedido */}
          {order.items
            ? <NightLink to={reorderHref(order)} variant="ghost" aria-label={`Pedir de novo o pedido nº ${order.number} de ${name}`}><RotateCcw className="size-4" aria-hidden />Pedir de novo</NightLink>
            : <NightLink to={`/${slug}`} variant="ghost"><Store className="size-4" aria-hidden />Ver cardápio</NightLink>}
          {confirming ? (
            <span className="ml-auto inline-flex items-center gap-1">
              <NightButton variant="ghost" className="text-danger-300 hover:text-danger-200" onClick={onRemove}>Remover</NightButton>
              <NightButton variant="ghost" className="text-night-soft hover:text-night-text" onClick={() => setConfirming(false)}>Cancelar</NightButton>
            </span>
          ) : (
            <NightButton variant="ghost" className="ml-auto min-w-11 text-night-muted hover:text-night-text" onClick={() => setConfirming(true)}
              aria-label={`Remover o pedido nº ${order.number} de ${name} deste aparelho`}>
              <Trash2 className="size-4" aria-hidden /><span className="hidden sm:inline">Remover</span>
            </NightButton>
          )}
        </div>
      </div>
    </li>
  )
}

export default function DeviceOrders() {
  useNightChrome('Pedidos neste aparelho — ORDENA')
  const [orders, setOrders] = useState<DeviceOrder[]>(() => readDeviceOrders())
  const [live, setLive] = useState<Record<string, LiveState>>({})
  const [online, setOnline] = useState(isOnline)

  const refresh = useCallback((list: DeviceOrder[]) => {
    if (!list.length) return
    if (!isOnline()) { setLive(Object.fromEntries(list.map((o) => [o.token, { state: 'error' } as LiveState]))); return }
    setLive(Object.fromEntries(list.map((o) => [o.token, { state: 'loading' } as LiveState])))
    for (const o of list) {
      supabase.rpc('get_order_public', { p_token: o.token }).then(({ data, error }) => {
        const next: LiveState = error ? { state: 'error' } : data ? { state: 'ok', order: data as Live } : { state: 'missing' }
        setLive((m) => ({ ...m, [o.token]: next }))
      }, () => setLive((m) => ({ ...m, [o.token]: { state: 'error' } })))
    }
  }, [])

  useEffect(() => { refresh(orders) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- só na abertura; depois por "Tentar de novo" e ao voltar a conexão
  useEffect(() => {
    const up = () => { setOnline(true); refresh(readDeviceOrders()) }
    const down = () => setOnline(false)
    // outra aba pode ter feito ou removido um pedido
    const sync = (e: StorageEvent) => { if (e.key === null || e.key === 'ordena:pedidos') setOrders(readDeviceOrders()) }
    window.addEventListener('online', up); window.addEventListener('offline', down); window.addEventListener('storage', sync)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); window.removeEventListener('storage', sync) }
  }, [refresh])

  const remove = (token: string) => { removeDeviceOrder(token); setOrders(readDeviceOrders()) }
  const failed = orders.length > 0 && orders.every((o) => live[o.token]?.state === 'error')

  return (
    <NightPage>
      <NightHeader />
      <main className="relative">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(55%_70%_at_85%_0%,rgb(234_88_12/0.14),transparent_70%)]" />
        <div className="relative mx-auto max-w-3xl px-5 pb-16 pt-8 sm:pt-12">
          <Eyebrow icon={Smartphone}>Só neste aparelho</Eyebrow>
          <h1 className="mt-3 text-[2rem] font-extrabold leading-tight tracking-tight sm:text-[2.5rem]">Pedidos neste aparelho</h1>
          <p className="mt-1 text-night-soft">Os pedidos feitos por este navegador ficam salvos aqui, sem conta e sem cadastro. Outro aparelho ou navegador não vê esta lista.</p>

          {(!online || failed) && orders.length > 0 && (
            <div role="status" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-night-line-strong bg-night-900 px-4 py-3">
              <p className="flex items-start gap-2 text-sm text-night-soft"><WifiOff className="mt-0.5 size-4 shrink-0 text-brand-400" aria-hidden />
                {online ? 'Não foi possível atualizar o andamento.' : 'Sem conexão.'} Mostrando o que foi salvo neste aparelho.</p>
              <NightButton variant="secondary" onClick={() => { setOnline(isOnline()); refresh(orders) }}><RefreshCw className="size-4" aria-hidden />Tentar de novo</NightButton>
            </div>
          )}

          <div className="mt-6">
            {orders.length === 0 ? (
              <Notice title="Nenhum pedido neste aparelho" action={
                <NightLink to="/lojas" variant="secondary"><Store className="size-4 text-brand-400" aria-hidden />Ver lojas</NightLink>
              }>Quando você fizer um pedido por este navegador, o atalho para acompanhar aparece aqui.</Notice>
            ) : (
              <>
                <p className="mb-3 text-sm text-night-muted">{orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'}, do mais recente para o mais antigo</p>
                <ul className="grid gap-3">
                  {orders.map((o) => <OrderCard key={o.token} order={o} live={live[o.token] ?? { state: 'loading' }} onRemove={() => remove(o.token)} />)}
                </ul>
                <p className="mt-6 flex items-start gap-2 text-xs text-night-muted"><ClipboardList className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Remover tira o atalho só deste aparelho; o pedido continua na loja e o link de acompanhamento segue valendo.</p>
              </>
            )}
          </div>
          <p className="mt-8 text-sm text-night-muted">Quer pedir de novo? <Link to="/lojas" className="inline-flex min-h-11 items-center font-bold text-brand-400 hover:text-brand-500">Ver lojas</Link></p>
        </div>
      </main>
      <NightFooter />
    </NightPage>
  )
}
