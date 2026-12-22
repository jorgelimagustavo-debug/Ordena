import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useBusy } from '@/lib/useBusy'
import { dateTime, FULFILLMENT, money, ORDER_STATUS, PAYMENT_METHODS, paymentLabel } from '@/lib/format'
import { Badge, Button, cn, Empty, Field, Input, LoadError, Modal, PageHeader, Select, Spinner, StaleDataAlert, Textarea, useToast } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { isValidWhatsapp, noticesFor, statusMessage, STATUS_NOTICES, whatsappUrl } from '@/lib/whatsapp'
import { BellRing, Bike, CalendarClock, Clock, MessageCircle, MessageSquareText, Printer, ShoppingBag, Utensils, Volume2, VolumeX } from 'lucide-react'
import { loadAddonGroups, markPrinted, preparePrintFrame, printedIds, printHtml, usePrintSettings } from '@/lib/printing'
import { fmtPhone, PAPERS, shouldAutoPrint, ticketHtml } from '@/lib/ticket'
import { dispatchLink } from '@/lib/dispatchCode'
import { addressLine, changeToBring, estimateFor, hasNotes, itemsSummary, nextActions, orderTiming, primaryAction, QUEUE_LIMIT, queueNotice, queueOldestFirst,
  queueTitle, sortQueue, unseenPending, type NextAction, type OrderTiming, type Urgency } from '@/lib/orderQueue'
import { storeTodayRange } from '@/lib/shiftReport'
import { PauseBanner, PauseButton, useStorePause } from '@/components/StorePause'
import { alertTick, loadSeen, markSeen, newTabId, soundUnlocked, unlockSound, type AnnounceLog } from '@/lib/newOrderAlert'
import { OrderSoundFields, useSoundPrefs } from '@/components/OrderSound'
import { m } from 'motion/react'
import { rise } from '@/lib/motion'
import { trackEvent } from '@/lib/analytics'
import { signalBridge } from '@/lib/n8nBridge'

interface Order { id: string; number: number; customer_name: string; customer_phone: string; fulfillment: string; address: Record<string, string> | null; zone_id: string | null
  subtotal: number; discount: number; delivery_fee: number; total: number; payment_method: string; payment_status: string; change_for: number | null
  status: string; notes: string | null; created_at: string; coupon_code: string | null; whatsapp_opened_at: string | null; source: string
  table_session_id?: string | null
  order_items: { id: string; name: string; quantity: number; total: number; addons: { id?: string; name: string }[]; notes: string | null }[] }

const OPEN = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery']
const DONE = ['delivered', 'cancelled']
const FULFILLMENT_ICON: Record<string, typeof Bike> = { delivery: Bike, pickup: ShoppingBag, dine_in: Utensils }
const URGENCY_CARD: Record<Urgency, string> = { normal: 'border-l-stone-200', attention: 'border-l-amber-400', late: 'border-l-red-500' }
const URGENCY_TEXT: Record<Urgency, string> = { normal: 'text-stone-500', attention: 'text-warning-700', late: 'font-semibold text-danger-700' }
const hhmm = (iso: string | number) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const addonIds = (o: Order) => o.order_items.flatMap((i) => (i.addons ?? []).map((a) => a.id ?? ''))

export default function Orders() {
  return <FeatureGate feature="order_management" permission="orders.view"><OrdersInner /></FeatureGate>
}

function OrdersInner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const [selId, setSelId] = useState<string | null>(null)
  const [snap, setSnap] = useState<Order | null>(null)
  const [cancelling, setCancelling] = useState<Order | null>(null)
  const [reason, setReason] = useState('')
  // ?novo=1 (atalho "Novo pedido" do Início): já abre o lançamento manual, se o perfil e o plano permitem
  const [manual, setManual] = useState(() => new URLSearchParams(location.search).get('novo') === '1' && t.can('orders.create'))
  // `${id}:${ação}` em andamento: uma ação por vez, com tempo limite (lib/useBusy)
  const { busy, run: once } = useBusy({ onTimeout: () => toast('A ação demorou demais para responder. Confira o pedido antes de tentar de novo.', 'warning') })
  const [now, setNow] = useState(() => Date.now())
  const print = usePrintSettings(tid)
  const [printed, setPrinted] = useState<string[]>(() => printedIds(tid))
  const [lastPrint, setLastPrint] = useState<Record<string, string>>({})
  const statuses = tab === 'open' ? OPEN : DONE
  // Fuso da loja: "pedido antigo" = em andamento desde antes da meia-noite de hoje na loja.
  const tzq = useData<{ timezone: string | null }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const dayStart = storeTodayRange(tzq.data?.timezone || 'America/Sao_Paulo', now).from
  // Só os antigos (para finalizar ou cancelar), do mais antigo ao mais novo.
  const [oldView, setOldView] = useState(false)
  // Contagens no servidor (cabeçalho apenas): pedidos em andamento e quantos são de dias anteriores.
  // Declarada antes da lista: quando os antigos acabam, a visão de antigos se desliga sozinha (showOld derivado).
  const counts = useData<{ total: number; older: number }>(async () => {
    if (tab !== 'open') return { data: { total: 0, older: 0 }, error: null }
    const base = () => supabase.from('orders').select('id', { count: 'exact', head: true }).eq('tenant_id', tid).in('status', OPEN)
    const [all, old] = await Promise.all([base(), base().lt('created_at', dayStart)])
    return { data: { total: all.count ?? 0, older: old.count ?? 0 }, error: all.error ?? old.error }
  }, [tid, tab, dayStart])
  const reloadCounts = counts.reload
  const showOld = tab === 'open' && oldView && (counts.data?.older ?? 1) > 0
  // A fila busca sempre os MAIS RECENTES (com limite) e mostra do mais antigo ao mais novo: pedido novo nunca fica de
  // fora por causa de pedidos antigos sem finalizar (pente-fino B2).
  const { data: rows, loading, error, reload } = useData<Order[]>(() => {
    const q = supabase.from('orders').select('*, order_items(id, name, quantity, total, addons, notes)').eq('tenant_id', tid).in('status', statuses)
    return showOld ? q.lt('created_at', dayStart).order('created_at', { ascending: true }).limit(QUEUE_LIMIT)
      : q.order('created_at', { ascending: false }).limit(tab === 'open' ? QUEUE_LIMIT : 100)
  }, [tid, tab, showOld, showOld ? dayStart : ''])
  const data = useMemo(() => (rows && tab === 'open' ? queueOldestFirst(rows) : rows), [rows, tab])
  const notice = tab === 'open' ? queueNotice({ total: counts.data?.total ?? null, shown: rows?.length ?? 0, older: counts.data?.older ?? null, oldView: showOld }) : null

  // a janela acompanha o pedido atualizado em tempo real; se ele saiu desta aba, mantém a última versão
  const sel = (selId && data?.find((o) => o.id === selId)) || (snap?.id === selId ? snap : null)
  const [seen, setSeen] = useState<string[]>(() => loadSeen(tid))
  const see = (ids: string[]) => { if (ids.length) setSeen(markSeen(tid, ids)) }
  const open = (o: Order) => { setSnap(o); setSelId(o.id); see([o.id]) }
  const close = () => { setSelId(null); setSnap(null) }
  // ?pedido=<id> (link do ORDENA Insight): abre a janela do pedido. Fora da aba atual, busca só ele
  // (a RLS e o filtro da loja valem do mesmo jeito); id desconhecido é ignorado.
  const [params, setParams] = useSearchParams()
  const linked = params.get('pedido')
  useEffect(() => {
    if (!linked || !data) return
    const clear = () => setParams((p) => { p.delete('pedido'); return p }, { replace: true })
    const hit = data.find((o) => o.id === linked)
    let alive = true
    const found: PromiseLike<{ data: unknown }> = hit ? Promise.resolve({ data: hit })
      : supabase.from('orders').select('*, order_items(id, name, quantity, total, addons, notes)').eq('tenant_id', tid).eq('id', linked).maybeSingle()
    void Promise.resolve(found).then(({ data: one }) => { if (!alive) return; if (one) open(one as Order); clear() })
    return () => { alive = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- abre uma vez quando a lista chega
  }, [linked, data === null])
  // depois de abrir, tira o ?novo=1 do endereço (voltar/recarregar não reabre)
  const wantsNew = params.get('novo') === '1'
  useEffect(() => {
    if (!wantsNew) return
    setParams((p) => { p.delete('novo'); return p }, { replace: true })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só ao parâmetro
  }, [wantsNew])
  const can = (p: string) => t.hasPermission(p)

  // pendentes (qualquer aba): base do alerta de pedido novo
  const { data: pendingRows, error: pendingError, reload: reloadPending } = useData<{ id: string; status: string; source: string }[]>(() => supabase.from('orders')
    .select('id, status, source').eq('tenant_id', tid).eq('status', 'pending').order('created_at', { ascending: false }).limit(QUEUE_LIMIT), [tid])
  // tempo estimado configurado (loja e regiões de entrega): base do destaque de atrasados
  const { data: storeEta } = useData<{ estimated_minutes: number | null } | null>(() => supabase.from('tenant_settings')
    .select('estimated_minutes').eq('tenant_id', tid).maybeSingle(), [tid])
  const { data: zoneRows } = useData<{ id: string; estimated_minutes: number | null }[]>(() => supabase.from('delivery_zones')
    .select('id, estimated_minutes').eq('tenant_id', tid), [tid])
  const zoneEta = useMemo(() => Object.fromEntries((zoneRows ?? []).map((z) => [z.id, z.estimated_minutes])), [zoneRows])
  const timing = (o: Order): OrderTiming => orderTiming(o.created_at, now, o.status, estimateFor(o, storeEta?.estimated_minutes, zoneEta))

  // Realtime: RLS garante que só chegam eventos do próprio estabelecimento
  useEffect(() => {
    const ch = supabase.channel(`orders-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, () => {
        reload(); reloadPending(); reloadCounts()
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tid, reload, reloadPending, reloadCounts])

  // relógio da fila (tempo de espera nos cartões)
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(i) }, [])

  const grouped = useMemo(() => statuses.map((s) => {
    const items = (data ?? []).filter((o) => o.status === s)
    // atrasados no topo de cada etapa (só na fila em andamento)
    return { s, items: tab === 'open' ? sortQueue(items, (o) => orderTiming(o.created_at, now, o.status, estimateFor(o, storeEta?.estimated_minutes, zoneEta)).lateBy) : items }
  }), [data, statuses, tab, now, storeEta, zoneEta])
  const pendingCount = tab === 'open' ? (data ?? []).filter((o) => o.status === 'pending').length : null
  const lateCount = tab === 'open' ? grouped.reduce((n, g) => n + g.items.filter((o) => timing(o).lateBy).length, 0) : 0

  // Alerta insistente: pedido novo (pendente e ainda não aberto neste aparelho) repete o aviso até ser aberto.
  const unseen = useMemo(() => unseenPending(pendingRows ?? [], new Set(seen)), [pendingRows, seen])
  const pause = useStorePause()
  const prefs = useSoundPrefs()
  const soundOn = prefs.repeat !== 'off'
  const [soundOpen, setSoundOpen] = useState(false)
  const [unlocked, setUnlocked] = useState(soundUnlocked)
  useEffect(() => {
    // o navegador só libera som após um gesto: o primeiro clique/toque/tecla na página já libera
    // (o aviso só se atualiza depois: mudar o layout no mesmo toque cancelaria a rolagem suave dos atalhos)
    const go = () => { void unlockSound().then((on) => { setTimeout(() => setUnlocked(on), 800) }) }
    window.addEventListener('pointerdown', go); window.addEventListener('keydown', go)
    return () => { window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go) }
  }, [])
  // Aviso sonoro sem duplicar: cada pedido novo toca conforme a repetição escolhida (ver alertTick/decideAlert).
  // Recargas do tempo real, pedido que sai da lista e outras abas não tocam de novo.
  const [tab_] = useState(newTabId)
  const localLog = useRef<{ log: AnnounceLog }>({ log: {} })
  const unseenKey = unseen.join(',')
  const pendingReady = pendingRows !== null
  useEffect(() => {
    if (!pendingReady || !soundOn || !unseen.length) return
    const tick = () => { alertTick({ tenantId: tid, tab: tab_, unseen, prefs, now: Date.now(), local: localLog.current }) }
    tick()
    const i = setInterval(tick, 1000)
    return () => clearInterval(i)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unseenKey, pendingReady, soundOn, prefs.tone, prefs.repeat, unlocked, tid, tab_])
  // pedidos que saíram de "pendente" (confirmados em outro aparelho, cancelados) não contam mais; nada a gravar

  useEffect(() => {
    if (pendingCount !== null || unseen.length) document.title = queueTitle(pendingCount ?? 0, unseen.length)
    else document.title = 'Pedidos · ORDENA'
  }, [pendingCount, unseen.length])
  useEffect(() => () => { document.title = 'ORDENA' }, [])
  // erro de carga (A1): sem dados desta aba mostra o erro com "Tentar de novo", nunca "Nenhum pedido aqui"
  const hasCurrent = (data ?? []).some((o) => statuses.includes(o.status))
  const retry = () => Promise.all([reload(), reloadPending(), reloadCounts()])
  const visible = grouped.filter((g) => tab === 'done' || g.items.length > 0 || g.s === 'pending')

  /** Imprime a comanda. O iframe é criado já no clique (gesto do usuário); os nomes dos grupos de adicionais
   *  são buscados em paralelo e a caixa de impressão abre em seguida. */
  async function printOrder(o: Order, opt: { frame?: HTMLIFrameElement; groups?: Promise<Record<string, string>>; silent?: boolean } = {}) {
    const frame = opt.frame ?? preparePrintFrame()
    const groups = opt.groups ?? loadAddonGroups(tid, addonIds(o))
    const r = await once(`${o.id}:print`, async () => {
      const reprint = printed.includes(o.id)
      const { paper, copies } = print.settings
      // talão de entrega leva o código + QR da saída em lote (conferência do entregador)
      const link = o.fulfillment === 'delivery' ? dispatchLink(location.origin, t.tenant.slug, o.number) : undefined
      const html = ticketHtml(o, { storeName: t.tenant.name, paper, copies, reprint, addonGroups: await groups, dispatchLink: link })
      const ok = printHtml(html, { kind: 'order', number: o.number, paper, copies, reprint }, frame)
      if (ok) {
        markPrinted(tid, o.id); setPrinted(printedIds(tid)); setLastPrint((x) => ({ ...x, [o.id]: new Date().toISOString() }))
        if (!opt.silent) toast(`Comanda #${o.number} ${reprint ? 'reenviada' : 'enviada'} para a impressora`)
      } else if (!opt.silent) toast('A impressão não abriu. Tente de novo pelo botão "Imprimir".', 'error')
      return ok
    })
    if (r === undefined && !opt.frame) frame.remove() // outra ação em andamento: nada foi impresso
    return r ?? false
  }

  async function move(o: Order, to: string, note?: string) {
    if (busy) return
    // impressão automática na confirmação: prepara no clique e imprime só depois que o servidor confirmar
    const auto = shouldAutoPrint(print.settings, o.status, to)
    const frame = auto ? preparePrintFrame() : null
    const groups = auto ? loadAddonGroups(tid, addonIds(o)) : null
    let ok: unknown
    const started = await once(`${o.id}:${to}`, async () => {
      ok = await run(() => supabase.rpc('update_order_status', { p_order: o.id, p_status: to, p_note: note ?? null }), auto ? undefined : 'Status atualizado')
      return true
    })
    if (started && ok !== undefined) {
      if (!t.tenant.is_test) trackEvent('order_status_changed', { tenant_id: tid, from: o.status, to })
      signalBridge({ type: 'order.status_changed', order_id: o.id }, t.tenant)
      if (frame && groups) {
        const printedOk = await printOrder({ ...o, status: to }, { frame, groups, silent: true })
        if (printedOk) toast('Pedido confirmado. Comanda enviada para impressão.')
        else toast('Pedido confirmado, mas a impressão não abriu. Use "Imprimir".', 'error')
      }
      close(); reload()
    } else frame?.remove()
  }
  async function pay(o: Order, status: 'paid' | 'refunded') {
    const started = await once(`${o.id}:pay`, async () => {
      await run(() => supabase.rpc('set_order_payment', { p_order: o.id, p_status: status }), status === 'paid' ? 'Pagamento confirmado' : 'Estorno registrado')
      return true
    })
    if (!started) return
    close(); reload()
  }

  const isBusy = (o: Order, what: string) => busy === `${o.id}:${what}`
  // até as preferências de impressão chegarem, imprimir/confirmar esperam (papel e automático corretos)
  const printReady = !print.loading
  const autoHint = `Ao confirmar, a comanda é impressa automaticamente (${PAPERS.find((p) => p.value === print.settings.paper)?.label.replace(' (padrão)', '')}).`

  return (
    <div>
      <PageHeader title="Pedidos" subtitle={tab === 'open' && (pendingCount || lateCount)
        ? <span className="flex flex-wrap gap-x-2">
          {!!pendingCount && <span className="font-medium text-warning-800">{pendingCount === 1 ? '1 pedido aguardando confirmação' : `${pendingCount} pedidos aguardando confirmação`}</span>}
          {lateCount > 0 && <span className="font-semibold text-danger-700">{lateCount === 1 ? '1 atrasado' : `${lateCount} atrasados`}</span>}</span>
        : 'Atualiza em tempo real'}
        actions={<>
          <PauseButton state={pause} />
          <Button variant="secondary" className="px-2.5" onClick={() => setSoundOpen(true)} aria-haspopup="dialog"
            aria-label={soundOn ? 'Som de novo pedido: ligado' : 'Som de novo pedido: desligado'}
            title={soundOn ? 'Som de novo pedido ligado neste aparelho (toque para ajustar)' : 'Som de novo pedido desligado neste aparelho (toque para ajustar)'}>
            {soundOn ? <Volume2 className="size-4" aria-hidden /> : <VolumeX className="size-4" aria-hidden />}</Button>
          <div className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm" role="group" aria-label="Lista de pedidos">
            {(['open', 'done'] as const).map((k) => <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k}
              className={cn('rounded-md px-3 py-1', tab === k ? 'bg-ink text-white' : '')}>{k === 'open' ? 'Em andamento' : 'Finalizados'}</button>)}
          </div>
          {t.can('orders.create') && <Button onClick={() => setManual(true)}>Novo pedido</Button>}
        </>} />
      <PauseBanner state={pause} />
      <Modal open={soundOpen} onClose={() => setSoundOpen(false)} title="Som de novo pedido">
        <p className="mb-3 text-sm text-stone-600">Toca um alarme no painel quando entra pedido novo, com o painel aberto.</p>
        <OrderSoundFields onUnlocked={setUnlocked} />
      </Modal>
      {unseen.length > 0 && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-warning-200 bg-warning-50 px-3 py-2.5 text-sm text-warning-950">
          <BellRing className="size-5 shrink-0 text-warning-700 motion-safe:animate-pulse" aria-hidden />
          <span className="min-w-0 flex-1 basis-48 font-medium">{unseen.length === 1 ? '1 pedido novo ainda não aberto' : `${unseen.length} pedidos novos ainda não abertos`}
            <span className="block text-xs font-normal text-warning-900">{!soundOn ? 'Som do alerta desligado neste aparelho.'
              : !unlocked ? 'O navegador bloqueou o som: toque em "Ativar som".'
              : prefs.repeat === 'until' ? 'O aviso sonoro repete até você abrir o pedido.'
              : prefs.repeat === '1' ? 'O aviso sonoro toca 1 vez por pedido novo.' : `O aviso sonoro toca ${prefs.repeat} vezes por pedido novo.`}</span></span>
          <span className="flex flex-wrap gap-2">
            {soundOn && !unlocked && <Button variant="secondary" className="px-3 py-1.5" onClick={() => void unlockSound().then(setUnlocked)}><Volume2 className="size-4" aria-hidden />Ativar som</Button>}
            {tab === 'open'
              ? <Button variant="secondary" className="px-3 py-1.5" onClick={() => document.getElementById('fila-pending')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Ver novos</Button>
              : <Button variant="secondary" className="px-3 py-1.5" onClick={() => setTab('open')}>Ver novos</Button>}
            <Button variant="secondary" className="px-3 py-1.5" onClick={() => see(unseen)}>Marcar como vistos</Button></span>
        </div>
      )}
      {notice?.olderText && (
        <div role="status" data-testid="fila-antigos" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-warning-200 bg-warning-50 px-3 py-2.5 text-sm text-warning-950">
          <CalendarClock className="size-5 shrink-0 text-warning-700" aria-hidden />
          <span className="min-w-0 flex-1 basis-48">{notice.olderText}</span>
          <Button variant="secondary" className="px-3 py-1.5" aria-pressed={showOld} onClick={() => setOldView((v) => !v)}>
            {showOld ? 'Voltar à fila' : 'Ver pedidos antigos'}</Button>
        </div>
      )}
      {showOld && <p className="mb-3 text-sm font-medium text-stone-700">Mostrando só pedidos em andamento de dias anteriores, do mais antigo ao mais novo.</p>}
      {notice?.hiddenText && <p role="note" data-testid="fila-janela" className="mb-3 text-sm text-stone-600">{notice.hiddenText}</p>}
      {!loading && error && hasCurrent && <StaleDataAlert className="mb-3" title="Não foi possível atualizar os pedidos" message={error} onRetry={retry} />}
      {!loading && !error && pendingError && <StaleDataAlert className="mb-3" title="Não foi possível verificar pedidos novos" message={pendingError} onRetry={reloadPending} />}
      {loading ? <Spinner /> : error && !hasCurrent ? <LoadError title="Não foi possível carregar os pedidos" message={error} onRetry={retry} />
        : (data?.length ?? 0) === 0 ? <Empty title="Nenhum pedido aqui">Pedidos feitos na sua loja aparecem automaticamente.</Empty> : (<>
        {tab === 'open' && visible.length > 1 && (
          <nav aria-label="Etapas da fila" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 lg:hidden">
            {visible.map((g) => (
              <button key={g.s} type="button" onClick={() => document.getElementById(`fila-${g.s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className={cn('flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm',
                  g.s === 'pending' && g.items.length ? 'border-warning-300 bg-warning-50 font-medium text-warning-900' : 'border-stone-300 bg-white text-stone-700')}>
                {ORDER_STATUS[g.s].label}<span className="tabular rounded-full bg-white/80 px-1.5 text-xs font-semibold">{g.items.length}</span></button>
            ))}
          </nav>
        )}
        <div className={cn('grid gap-4', tab === 'open' ? 'sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]' : '')}>
          {visible.map((g) => (
            <section key={g.s} id={`fila-${g.s}`} aria-label={ORDER_STATUS[g.s].label} className="scroll-mt-20">
              <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-stone-700">{ORDER_STATUS[g.s].label}<Badge tone={g.s === 'pending' && g.items.length ? 'amber' : 'stone'}>{g.items.length}</Badge></h2>
              {g.items.length === 0 && g.s === 'pending' && <p className="rounded-card border border-dashed border-stone-300 p-3 text-center text-xs text-stone-500">Nenhum pedido esperando. Os novos chegam aqui com aviso sonoro.</p>}
              <ul className="space-y-2">
                {g.items.map((o) => <OrderCard key={o.id} o={o} timing={timing(o)} isNew={unseen.includes(o.id)} printed={printed.includes(o.id)} action={tab === 'open' ? primaryAction(o, can) : null}
                  autoPrint={o.status === 'pending' && print.settings.auto_print_on_confirm} printReady={printReady} busy={busy?.startsWith(`${o.id}:`) ? busy.split(':')[1] : null} locked={!!busy}
                  onOpen={() => open(o)} onAction={(a) => move(o, a.to)} onPrint={() => void printOrder(o)} />)}
              </ul>
            </section>
          ))}
        </div>
      </>)}

      {sel && (() => {
        const age = timing(sel)
        const change = changeToBring(sel)
        const FIcon = FULFILLMENT_ICON[sel.fulfillment] ?? ShoppingBag
        const addr = addressLine(sel.address)
        return (
        <Modal open onClose={close} title={`Pedido #${sel.number}`} wide
          footer={<>
            <Button variant="secondary" className="mr-auto" loading={isBusy(sel, 'print')} disabled={!printReady} onClick={() => void printOrder(sel)}>
              {!isBusy(sel, 'print') && <Printer className="size-4" aria-hidden />}{printed.includes(sel.id) ? 'Reimprimir' : 'Imprimir'}</Button>
            {!DONE.includes(sel.status) && t.hasPermission('orders.cancel') &&
              <Button variant="danger" disabled={!!busy} onClick={() => { setCancelling(sel); close() }}>Cancelar</Button>}
            {sel.payment_status !== 'paid' && sel.status !== 'cancelled' && t.hasPermission('orders.confirm') &&
              <Button variant="secondary" loading={isBusy(sel, 'pay')} disabled={!!busy} onClick={() => pay(sel, 'paid')}>Confirmar pagamento</Button>}
            {sel.payment_status === 'paid' && t.hasPermission('orders.cancel') &&
              <Button variant="secondary" loading={isBusy(sel, 'pay')} disabled={!!busy} onClick={() => pay(sel, 'refunded')}>Registrar estorno</Button>}
            {nextActions(sel, can).map((n) => <Button key={n.to} className="grow sm:grow-0" loading={isBusy(sel, n.to)} disabled={!!busy || (n.to === 'confirmed' && !printReady)} onClick={() => move(sel, n.to)}>{n.label}</Button>)}
          </>}>
          <div className="flex flex-wrap items-center gap-2"><Badge tone={ORDER_STATUS[sel.status].tone}>{ORDER_STATUS[sel.status].label}</Badge>
            <Badge>{FULFILLMENT[sel.fulfillment]}</Badge>{sel.source === 'manual' && <Badge>{sel.table_session_id ? 'lançado na mesa' : 'lançado no balcão'}</Badge>}
            {sel.whatsapp_opened_at && <Badge tone="green">cliente abriu o WhatsApp</Badge>}
            {printed.includes(sel.id) && <Badge><Printer className="size-3" aria-hidden />comanda impressa{lastPrint[sel.id] ? ` às ${hhmm(lastPrint[sel.id])}` : ''}</Badge>}
            <span className={cn('ml-auto flex items-center gap-1 text-xs', URGENCY_TEXT[age.urgency])}><Clock className="size-3.5" aria-hidden />
              Feito às {hhmm(sel.created_at)} ({age.label}){age.lateBy ? ` · atrasado ${age.lateBy} min` : !age.estimate && age.urgency === 'late' ? ' · atrasado' : ''}</span></div>
          {age.dueAt && (
            <p className={cn('text-xs', age.lateBy ? 'font-medium text-danger-700' : 'text-stone-600')}>
              Previsto até {hhmm(age.dueAt)} (tempo estimado de {age.estimate} min{sel.fulfillment === 'delivery' && sel.zone_id && zoneEta[sel.zone_id] ? ' da região' : ' da loja'}).</p>
          )}
          {sel.status === 'pending' && (
            <p className="flex items-center gap-1.5 text-xs text-stone-600"><Printer className="size-3.5 shrink-0" aria-hidden />
              {print.settings.auto_print_on_confirm ? autoHint : 'Impressão automática desligada: use "Imprimir" quando quiser.'}</p>
          )}
          {sel.notes?.trim() && (
            <p className="flex gap-2 rounded-control border border-warning-200 bg-warning-50 p-2.5 text-sm text-warning-950">
              <MessageSquareText className="mt-0.5 size-4 shrink-0 text-warning-700" aria-hidden /><span><span className="font-semibold">Observação do pedido:</span> {sel.notes}</span></p>
          )}
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-control border border-line p-2.5">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Cliente</p>
              <p className="font-medium">{sel.customer_name}</p>
              {sel.customer_phone && (isValidWhatsapp(sel.customer_phone)
                ? <a className="text-stone-600 underline" href={whatsappUrl(sel.customer_phone, '')} target="_blank" rel="noopener noreferrer">{fmtPhone(sel.customer_phone)}</a>
                : <span className="text-stone-600">{fmtPhone(sel.customer_phone)}</span>)}
            </div>
            <div className="rounded-control border border-line p-2.5">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Recebimento</p>
              <p className="flex items-center gap-1.5 font-medium"><FIcon className="size-4 text-stone-500" aria-hidden />{FULFILLMENT[sel.fulfillment] ?? sel.fulfillment}</p>
              {sel.fulfillment === 'delivery' ? (addr ? <p className="text-stone-700">{addr}</p> : <p className="text-warning-800">Sem endereço informado</p>)
                : <p className="text-stone-600">{sel.fulfillment === 'dine_in' ? 'Consumo no local' : 'Cliente retira no balcão'}</p>}
              {sel.address?.reference && <p className="text-xs text-stone-500">Ref.: {sel.address.reference}</p>}
            </div>
            <div className="rounded-control border border-line p-2.5">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Pagamento</p>
              <p className="font-medium">{paymentLabel(sel.payment_method)}</p>
              {sel.payment_status === 'paid' ? <Badge tone="green">pago</Badge> : sel.payment_status === 'refunded' ? <Badge tone="red">estornado</Badge> : <Badge tone="amber">a receber</Badge>}
              {sel.change_for ? <p className="tabular mt-1 text-stone-700">Troco para {money(sel.change_for)}{change ? <> · <strong>levar {money(change)}</strong></> : ' · sem troco'}</p> : null}
            </div>
          </div>
          {sel.status !== 'cancelled' && isValidWhatsapp(sel.customer_phone) && (
            <div className="rounded-control border border-success-200 bg-success-50 p-2">
              <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-success-800"><MessageCircle className="size-3.5" aria-hidden />Avisar o cliente no WhatsApp</p>
              <div className="flex flex-wrap gap-2">
                {noticesFor(sel.fulfillment).map((k) => (
                  <a key={k} href={whatsappUrl(sel.customer_phone, statusMessage(k, sel.customer_name, sel.number, t.tenant.name))} target="_blank" rel="noopener noreferrer"
                    className="rounded-md border border-success-300 bg-white px-2.5 py-1.5 text-sm font-medium text-success-800 hover:bg-success-100">{STATUS_NOTICES[k]}</a>
                ))}
              </div>
            </div>
          )}
          <div>
            <ul className="divide-y divide-stone-100 text-sm" aria-label="Itens do pedido">
              {sel.order_items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 py-2"><span><span className="tabular font-semibold">{i.quantity}x</span> {i.name}
                  {i.addons?.length > 0 && <span className="block text-xs text-stone-500">+ {i.addons.map((a) => a.name).join(', ')}</span>}
                  {i.notes && <span className="block text-xs font-medium text-warning-800">Obs.: {i.notes}</span>}</span>
                  <span className="tabular shrink-0">{money(i.total)}</span></li>
              ))}
            </ul>
            <dl className="tabular mt-2 space-y-0.5 border-t border-line pt-2 text-sm">
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(sel.subtotal)}</dd></div>
              {Number(sel.discount) > 0 && <div className="flex justify-between"><dt>Desconto {sel.coupon_code && `(${sel.coupon_code})`}</dt><dd>- {money(sel.discount)}</dd></div>}
              {sel.fulfillment === 'delivery' && <div className="flex justify-between"><dt>Entrega</dt><dd>{money(sel.delivery_fee)}</dd></div>}
              <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd>{money(sel.total)}</dd></div>
            </dl>
          </div>
        </Modal>
        )
      })()}

      {cancelling && (
        <Modal open onClose={() => setCancelling(null)} title={`Cancelar pedido #${cancelling.number}?`}
          footer={<><Button variant="secondary" onClick={() => setCancelling(null)}>Voltar</Button>
            <Button variant="danger" loading={isBusy(cancelling, 'cancelled')} disabled={reason.trim().length < 3} onClick={async () => { await move(cancelling, 'cancelled', reason); setCancelling(null); setReason('') }}>Cancelar pedido</Button></>}>
          <Field label="Motivo do cancelamento"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
      {manual && <ManualOrder onClose={() => setManual(false)} onDone={() => { setManual(false); reload() }} />}
    </div>
  )
}

/** Cartão da fila: leitura rápida (número, espera, modalidade, cliente, itens, pagamento) e a próxima ação a um toque. */
function OrderCard({ o, timing: age, isNew, printed, action, autoPrint, printReady, busy, locked, onOpen, onAction, onPrint }: {
  o: Order; timing: OrderTiming; isNew: boolean; printed: boolean; action: NextAction | null; autoPrint: boolean; printReady: boolean; busy: string | null; locked: boolean
  onOpen: () => void; onAction: (a: NextAction) => void; onPrint: () => void }) {
  const items = itemsSummary(o.order_items)
  const change = changeToBring(o)
  const FIcon = FULFILLMENT_ICON[o.fulfillment] ?? ShoppingBag
  const finished = DONE.includes(o.status)
  return (
    // Pedido novo (ainda não visto) entra subindo de leve; os demais aparecem sem animação.
    <m.li {...rise} initial={isNew ? rise.initial : false} className={cn('overflow-hidden rounded-card border border-l-4 border-line bg-white transition-shadow hover:shadow-sm', URGENCY_CARD[age.urgency])}>
      <button type="button" onClick={onOpen} className="block w-full p-3 text-left">
        <div className="flex items-baseline justify-between gap-2">
          <span className="flex items-center gap-1.5"><span className="text-base font-bold tracking-tight">#{o.number}</span>
            {isNew && <Badge tone="amber"><BellRing className="size-3" aria-hidden />novo</Badge>}</span>
          <span className={cn('flex items-center gap-1 text-xs', finished ? 'text-stone-500' : URGENCY_TEXT[age.urgency])}>
            {finished ? dateTime(o.created_at) : <><Clock className="size-3" aria-hidden />{age.label}{age.lateBy ? ` · atrasado ${age.lateBy} min` : !age.estimate && age.urgency === 'late' ? ' · atrasado' : ''}</>}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-stone-800"><FIcon className="size-4 shrink-0 text-stone-500" aria-hidden />
            <span className="shrink-0">{FULFILLMENT[o.fulfillment] ?? o.fulfillment}</span>
            {o.fulfillment === 'delivery' && o.address?.neighborhood && <span className="truncate font-normal text-stone-500">· {o.address.neighborhood}</span>}</span>
          <span className="tabular shrink-0 font-semibold">{money(o.total)}</span>
        </div>
        <p className="truncate text-sm text-stone-600">{o.customer_name}</p>
        {items.text && <p className="mt-1 line-clamp-2 text-xs text-stone-500">{items.text}</p>}
        <div className="mt-1.5 flex flex-wrap gap-1">
          {finished && <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>}
          {o.payment_status === 'paid' ? <Badge tone="green">pago</Badge> : <Badge tone="amber">a receber</Badge>}
          <Badge>{paymentLabel(o.payment_method)}</Badge>
          {change && <Badge tone="orange">levar troco {money(change)}</Badge>}
          {hasNotes(o) && <Badge tone="violet"><MessageSquareText className="size-3" aria-hidden />obs.</Badge>}
          {printed && <Badge tone="stone"><Printer className="size-3" aria-hidden />impressa</Badge>}
        </div>
      </button>
      {action && (
        <div className="flex gap-2 border-t border-stone-100 bg-stone-50/60 px-3 py-2">
          <Button className="min-w-0 grow px-3 py-1.5" loading={busy === action.to} disabled={locked || (action.to === 'confirmed' && !printReady)} onClick={() => onAction(action)}
            title={autoPrint ? 'Confirma e imprime a comanda' : undefined}>
            {autoPrint && busy !== action.to && <Printer className="size-3.5" aria-hidden />}{action.short}</Button>
          <Button variant="secondary" className="shrink-0 px-2.5 py-1.5" loading={busy === 'print'} disabled={(locked && busy !== 'print') || !printReady} onClick={onPrint}
            aria-label={printed ? 'Reimprimir comanda' : 'Imprimir comanda'} title={printed ? 'Reimprimir comanda' : 'Imprimir comanda'}>
            {busy !== 'print' && <Printer className="size-4" aria-hidden />}</Button>
        </div>
      )}
    </m.li>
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
