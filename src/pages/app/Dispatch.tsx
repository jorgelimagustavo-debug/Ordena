// Central de Despacho: a loja vê os pedidos de entrega prontos, filtra (bairro, região, status, horário,
// pagamento), recebe sugestões de agrupamento pelo bairro/região digitados (sem distância nem GPS), revisa
// e monta a saída (LOTE-0001), troca o entregador antes da saída, despacha pela loja depois da conferência
// completa e resolve as paradas não entregues (nova tentativa, voltar para a loja, cancelar).
// Todas as regras ficam no banco (0036 + 0037): esta tela só chama as funções e mostra o resultado.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, Bike, CheckCircle2, MessageCircle, PackageCheck, Printer, RefreshCw, Route, Sparkles, Undo2, UserRound, X, XCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useBusy } from '@/lib/useBusy'
import { DELIVERY_STATUS, money, ORDER_STATUS, PAYMENT_METHODS, paymentLabel } from '@/lib/format'
import {
  AGE_BUCKET, courierState, dispatchCode, groupSuggestions, inAgeBucket, minutesSince, neighborhoodOf, OCCURRENCE, runNoticeMessage,
  runSheetHtml, runStage, runTotals, stopAddress, stopPending, type AgeBucket, type Run, type RunStop, type RunStopOrder,
} from '@/lib/dispatch'
import { isValidWhatsapp, whatsappUrl } from '@/lib/whatsapp'
import { preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import {
  Alert, Badge, Button, Card, Checkbox, cn, confirmAction, Empty, Field, IconButton, LoadError, Modal, PageHeader, SegmentedControl, Select, SkeletonList, StaleDataAlert, Stat,
  Table, Textarea, useToast,
} from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { SortableList } from '@/components/ui/sortable'
import { RUN_SELECT, toRun, type RunRow } from '@/components/DeliveryRuns'
import { storeTodayRange } from '@/lib/shiftReport'

interface Courier { id: string; name: string; is_active: boolean; tenant_user_id: string | null }
type DRow = { id: string; status: string; courier_id: string; run_id: string | null; run_position: number | null }
interface POrder extends RunStopOrder { status: string; zone_id: string | null; created_at: string; deliveries: DRow | DRow[] | null }
interface Member { id: string; user_id: string; display_name: string | null }
interface Summary { runs: number; dispatched_runs: number; orders_dispatched: number; avg_orders_per_run: number; open: number; in_progress: number
  partial: number; closed: number; stops_with_occurrence: number }

const ORDER_SELECT = 'id, number, customer_name, customer_phone, address, zone_id, total, payment_method, payment_status, change_for, notes, status, created_at, ' +
  'deliveries(id, status, courier_id, run_id, run_position)'
const one = (o: POrder) => (Array.isArray(o.deliveries) ? o.deliveries[0] : o.deliveries) ?? null
const hhmm = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—')
const plural = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`
const norm = (s: string) => s.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '')

type StatusFilter = 'ready' | 'preparing' | 'all'
type Resolve = { kind: 'retry' | 'cancel'; run: Run; stop: RunStop; courier: string; note: string }

export default function Dispatch() {
  return <FeatureGate feature="delivery_management" permission="deliveries.view"><DispatchInner /></FeatureGate>
}

function DispatchInner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const print = usePrintSettings(t.tenant.tenant_id)
  const tid = t.tenant.tenant_id
  const canManage = t.can('deliveries.manage')

  // "Hoje" é o dia da loja (tenants.timezone), não o do aparelho; sem fuso, o mesmo padrão do servidor.
  const tzq = useData<{ timezone: string | null }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const tz = tzq.data?.timezone || 'America/Sao_Paulo'
  const couriers = useData<Courier[]>(() => supabase.from('couriers').select('id, name, is_active, tenant_user_id').eq('tenant_id', tid).order('name'), [tid])
  const orders = useData<POrder[]>(() => supabase.from('orders').select(ORDER_SELECT).eq('tenant_id', tid).eq('fulfillment', 'delivery')
    .in('status', ['confirmed', 'preparing', 'ready', 'out_for_delivery']).order('created_at'), [tid])
  const zones = useData<{ id: string; name: string }[]>(() => supabase.from('delivery_zones').select('id, name').eq('tenant_id', tid), [tid])
  const members = useData<Member[]>(() => supabase.from('tenant_users').select('id, user_id, display_name').eq('tenant_id', tid), [tid])
  const runs = useData<RunRow[]>(() => supabase.from('delivery_runs').select(RUN_SELECT).eq('tenant_id', tid)
    .in('status', ['open', 'dispatched', 'partial']).order('created_at'), [tid])
  const closed = useData<RunRow[]>(() => supabase.from('delivery_runs').select(RUN_SELECT).eq('tenant_id', tid).eq('status', 'closed')
    .gte('closed_at', storeTodayRange(tz).from).order('closed_at', { ascending: false }).limit(30), [tid, tz])
  const settings = useData<{ max_stops: number; allow_next_while_out: boolean }>(() => supabase.rpc('get_dispatch_settings', { p_tenant: tid }), [tid])
  const summary = useData<Summary>(() => { const day = storeTodayRange(tz)
    return supabase.rpc('delivery_runs_summary', { p_tenant: tid, p_from: day.from, p_to: day.to }) }, [tid, tz])
  const notices = useData<{ run_id: string; order_id: string }[]>(() => supabase.from('delivery_run_events').select('run_id, order_id')
    .eq('tenant_id', tid).eq('event_type', 'notice_opened').gte('created_at', storeTodayRange(tz).from), [tid, tz])

  const [selected, setSelected] = useState<string[]>([])
  const [bairro, setBairro] = useState('')
  const [zone, setZone] = useState('')
  const [status, setStatus] = useState<StatusFilter>('ready')
  const [age, setAge] = useState<AgeBucket>('all')
  const [pay, setPay] = useState('')
  const [review, setReview] = useState<{ ids: string[]; courier: string } | null>(null)
  const [swap, setSwap] = useState<{ run: Run; courier: string } | null>(null)
  const [resolve, setResolve] = useState<Resolve | null>(null)
  // uma ação por vez, com tempo limite (lib/useBusy); os botões só liberam com o quadro já recarregado
  const { busy, run: once, blocked } = useBusy({ onTimeout: () => toast('A ação demorou demais para responder. Confira o quadro antes de tentar de novo.', 'warning') })

  // devolve a promessa: as ações só liberam os botões com o quadro já atualizado (evita reordenar sobre dados velhos)
  const reloadAll = () => Promise.all([orders.reload(), runs.reload(), closed.reload(), summary.reload(), notices.reload()])
  useEffect(() => {
    const again = () => { orders.reload(); runs.reload(); closed.reload(); summary.reload() }
    const ch = supabase.channel(`dispatch-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${tid}` }, again)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_runs', filter: `tenant_id=eq.${tid}` }, again)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, () => orders.reload())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tid, orders.reload, runs.reload, closed.reload, summary.reload])

  const maxStops = settings.data?.max_stops ?? 20
  const allowNext = settings.data?.allow_next_while_out ?? true
  const zoneName = useMemo(() => new Map((zones.data ?? []).map((z) => [z.id, z.name])), [zones.data])
  const memberName = (userId?: string | null) => (userId ? members.data?.find((m) => m.user_id === userId)?.display_name ?? 'Equipe' : '—')
  const allCouriers = couriers.data ?? []
  const courierName = (id?: string | null) => allCouriers.find((c) => c.id === id)?.name ?? 'Entregador'
  const withLogin = allCouriers.filter((c) => c.is_active && c.tenant_user_id)

  const list = useMemo(() => (runs.data ?? []).map((r) => ({ row: r, run: toRun(r) })), [runs.data])
  const activeRunIds = new Set(list.map((x) => x.run.id))
  const openRuns = list.filter((x) => x.run.status === 'open')
  const outRuns = list.filter((x) => x.run.status === 'dispatched' || x.run.status === 'partial')
  const runInfo = list.map((x) => ({ id: x.run.id, status: x.run.status, courier_id: x.row.courier_id, code: x.run.code, pending: x.run.stops.filter(stopPending).length }))
  const singles = (orders.data ?? []).flatMap((o) => { const d = one(o); return d ? [d] : [] })
  const stateOf = (id: string) => courierState(id, runInfo, singles)

  // pedidos de entrega fora de saída ativa e ainda não retirados
  const pool = (orders.data ?? []).filter((o) => {
    const d = one(o)
    return (o.status === 'ready' || o.status === 'confirmed' || o.status === 'preparing') && d?.status !== 'picked_up' && !(d?.run_id && activeRunIds.has(d.run_id))
  })
  const ready = pool.filter((o) => o.status === 'ready')
  const bairros = groupKeys(pool.map((o) => neighborhoodOf(o.address)))
  const shown = pool.filter((o) => (status === 'all' || (status === 'ready' ? o.status === 'ready' : o.status !== 'ready'))
    && (!bairro || norm(neighborhoodOf(o.address)) === bairro)
    && (!zone || o.zone_id === zone)
    && inAgeBucket(o.created_at, age)
    && (!pay || (pay === 'paid' ? o.payment_status === 'paid' : pay === 'collect' ? o.payment_status !== 'paid' : o.payment_method === pay)))
  const sel = selected.filter((id) => ready.some((o) => o.id === id))
  const byBairro = groupSuggestions(ready, (o) => neighborhoodOf(o.address))
  const byZone = groupSuggestions(ready, (o) => (o.zone_id ? zoneName.get(o.zone_id) ?? '' : ''))
  const filtersOn = !!(bairro || zone || age !== 'all' || pay || status !== 'ready')

  // outra ação ainda gravando/recarregando: o botão fica desativado (blocked) em vez de perder o clique

  async function act<T>(key: string, fn: () => PromiseLike<{ data: T; error: unknown }>, ok?: string) {
    return once(key, async () => {
      try { return await run(fn as never, ok) as T | null | undefined } finally { await reloadAll().catch(() => undefined) }
    })
  }

  function pick(ids: string[]) {
    const next = [...new Set([...sel, ...ids])].slice(0, maxStops)
    setSelected(next)
    if (sel.length + ids.length > maxStops) toast(`Uma saída tem no máximo ${maxStops} paradas: ficaram os ${maxStops} primeiros.`)
  }

  async function confirmReview() {
    if (!review?.courier || !review.ids.length) return
    const name = courierName(review.courier)
    const existing = openRuns.find((x) => x.row.courier_id === review.courier)
    if (existing) {
      let added = 0
      await once('review', async () => {
        try {
          for (const id of review.ids) { const r = await run(() => supabase.rpc('delivery_run_add', { p_run: existing.run.id, p_order: id })); if (r !== undefined) added++; else break }
        } finally { await reloadAll().catch(() => undefined) }
      })
      if (added) { toast(`${plural(added, 'pedido adicionado', 'pedidos adicionados')} à ${existing.run.code ?? 'saída'} de ${name}`); setSelected([]); setReview(null) }
      return
    }
    const r = await act('review', () => supabase.rpc('create_delivery_run', { p_tenant: tid, p_courier: review.courier, p_orders: review.ids }),
      `Saída montada para ${name}: ${plural(review.ids.length, 'pedido', 'pedidos')}`)
    if (r !== undefined) { setSelected([]); setReview(null) }
  }

  async function move(r: Run, idx: number, dir: -1 | 1) {
    const ids = stopsOf(r).map((s) => s.order.id)
    const j = idx + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[idx], ids[j]] = [ids[j], ids[idx]]
    await reorderRun(r, ids)
  }
  // Ordem nova das paradas (arraste ou setas): aparece na hora e o servidor grava a lista inteira;
  // depois da gravação vale de novo o que o servidor devolveu (se falhar, volta a ordem anterior).
  const [runOrder, setRunOrder] = useState<Record<string, string[]>>({})
  const stopsOf = (r: Run) => {
    const o = runOrder[r.id]
    return o ? [...r.stops].sort((a, b) => o.indexOf(a.order.id) - o.indexOf(b.order.id)) : r.stops
  }
  async function reorderRun(r: Run, ids: string[]) {
    setRunOrder((m) => ({ ...m, [r.id]: ids }))
    try { await act(`${r.id}:move`, () => supabase.rpc('delivery_run_reorder', { p_run: r.id, p_orders: ids })) }
    finally { setRunOrder((m) => { const next = { ...m }; delete next[r.id]; return next }) }
  }

  async function removeStop(r: Run, s: RunStop) {
    await act(`${r.id}:rm`, () => supabase.rpc('delivery_run_remove', { p_run: r.id, p_order: s.order.id }),
      r.stops.length === 1 ? 'Saída desfeita: o pedido voltou para Prontos para sair' : `Pedido #${s.order.number} voltou para Prontos para sair`)
  }

  async function cancelRun(r: Run) {
    const yes = await confirmAction({ title: `Desfazer a ${r.code ?? 'saída'} de ${courierName(r.courier_id)}?`, tone: 'danger', confirmLabel: 'Desfazer saída', cancelLabel: 'Voltar',
      message: 'Os pedidos voltam para "Prontos para sair", sem entregador. Nada muda no pedido em si.' })
    if (yes) await act(`${r.id}:cancel`, () => supabase.rpc('cancel_delivery_run', { p_run: r.id }), 'Saída desfeita')
  }

  async function storeDispatch(r: Run) {
    const tot = runTotals(r.stops)
    const yes = await confirmAction({ title: `Despachar a ${r.code ?? 'saída'} pela loja?`, confirmLabel: 'Despachar agora', cancelLabel: 'Voltar',
      message: `${courierName(r.courier_id)} sai com ${plural(r.stops.length, 'parada', 'paradas')}, todas conferidas. A cobrar ${money(tot.collect)}` +
        `${tot.change > 0 ? `, troco a levar ${money(tot.change)}` : ''}. Os pedidos passam para "Saiu para entrega" e o despacho fica registrado em seu nome.` })
    if (yes) await act(`${r.id}:dispatch`, () => supabase.rpc('store_dispatch_run', { p_run: r.id }), `${r.code ?? 'Saída'} despachada pela loja`)
  }

  async function confirmSwap() {
    if (!swap?.courier) return
    const r = await act('swap', () => supabase.rpc('delivery_run_set_courier', { p_run: swap.run.id, p_courier: swap.courier }),
      `${swap.run.code ?? 'Saída'} agora é de ${courierName(swap.courier)}: a conferência recomeça`)
    if (r !== undefined) setSwap(null)
  }

  async function returnStop(r: Run, s: RunStop) {
    const yes = await confirmAction({ title: `Pedido #${s.order.number} voltou para a loja?`, confirmLabel: 'Confirmar retorno', cancelLabel: 'Voltar',
      message: `O pedido sai da ${r.code ?? 'saída'} e volta para "Pronto", em Prontos para sair, para uma nova saída. Fica registrado no histórico.` })
    if (yes) await act(`${s.delivery_id}:return`, () => supabase.rpc('resolve_run_stop', { p_delivery: s.delivery_id, p_action: 'return' }),
      `Pedido #${s.order.number} voltou para Prontos para sair`)
  }

  async function confirmResolve() {
    if (!resolve) return
    const { kind, stop: s, courier, note } = resolve
    const r = kind === 'retry'
      ? await act('resolve', () => supabase.rpc('resolve_run_stop', { p_delivery: s.delivery_id, p_action: 'retry', p_courier: courier || null }),
          `Nova tentativa do pedido #${s.order.number} com ${courierName(courier || resolve.run.courier_id)}`)
      : await act('resolve', () => supabase.rpc('resolve_run_stop', { p_delivery: s.delivery_id, p_action: 'cancel', p_note: note.trim() || null }),
          `Pedido #${s.order.number} cancelado`)
    if (r !== undefined) setResolve(null)
  }

  async function printSheet(r: Run) {
    // iframe criado no clique; a folha usa a saída como está no servidor agora
    const frame = preparePrintFrame()
    const fresh = await supabase.from('delivery_runs').select(RUN_SELECT).eq('id', r.id).maybeSingle()
    const name = courierName(r.courier_id)
    const html = runSheetHtml(fresh.data ? toRun(fresh.data as unknown as RunRow) : r, { storeName: t.tenant.name, courierName: name, paper: print.settings.paper })
    if (printHtml(html, { kind: 'run', paper: print.settings.paper, copies: 1 }, frame)) toast(`Folha da ${r.code ?? 'saída'} enviada para a impressora`)
    else toast('A impressão não abriu. Tente de novo.', 'error')
  }

  function notice(r: Run, s: RunStop) {
    // registra que o aviso foi aberto (não envia nada); falha aqui não impede o wa.me
    if (canManage) void supabase.rpc('log_run_notice', { p_run: r.id, p_order: s.order.id }).then(() => notices.reload())
  }

  const reviewOrders = (review?.ids ?? []).map((id) => ready.find((o) => o.id === id)).filter((o): o is POrder => !!o)
  const reviewOpen = review ? openRuns.find((x) => x.row.courier_id === review.courier) : undefined
  const reviewTotal = reviewOrders.length + (reviewOpen?.run.stops.length ?? 0)
  const reviewState = review?.courier ? stateOf(review.courier) : null
  const reviewBlocked = !!review?.courier && !allowNext && reviewState?.kind === 'out'
  const s = summary.data
  const loading = orders.loading && !orders.data
  // erro de carga (A1): sem dados mostra o erro no lugar da lista; com dados antigos, um aviso no topo
  const failed = [orders, runs, couriers].filter((q) => q.error)
  const stale = failed.filter((q) => q.data)
  const retryAll = () => Promise.all([reloadAll(), couriers.reload()])

  return (
    <div className="space-y-6">
      <PageHeader title="Central de Despacho"
        subtitle="Monte saídas por bairro ou região, confira e despache. A ordem das paradas é sempre a da loja: sem GPS nem distância."
        actions={<Link to="../entregas" className="text-sm font-medium text-stone-600 underline-offset-2 hover:underline">Entregas e entregadores</Link>} />

      {stale.length > 0 && <StaleDataAlert title="Não foi possível atualizar a Central" message={stale[0].error} onRetry={retryAll} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Prontos para sair" value={<span className="tabular">{ready.length}</span>} hint={`até ${maxStops} paradas por saída`} />
        <Stat label="Em montagem" value={<span className="tabular">{openRuns.length}</span>} />
        <Stat label="Na rua" value={<span className="tabular">{outRuns.filter((x) => x.run.status === 'dispatched').length}</span>} />
        <Stat label="Com pendência" value={<span className="tabular">{outRuns.filter((x) => x.run.stops.some(stopPending)).length}</span>} />
        <Stat label="Concluídas hoje" value={<span className="tabular">{s?.closed ?? '—'}</span>}
          hint={s && s.dispatched_runs > 0 ? `${s.orders_dispatched} pedidos · média ${String(s.avg_orders_per_run).replace('.', ',')} por saída` : undefined} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="Prontos para sair" actions={<span className="text-xs text-stone-500">Só pedidos de entrega no estado Pronto entram numa saída.</span>}>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4" role="group" aria-label="Filtros dos pedidos">
              <Field label="Bairro"><Select value={bairro} onChange={(e) => setBairro(e.target.value)}>
                <option value="">Todos os bairros</option>
                {bairros.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}</Select></Field>
              <Field label="Região"><Select value={zone} onChange={(e) => setZone(e.target.value)} disabled={!zones.data?.length}>
                <option value="">{zones.data?.length ? 'Todas as regiões' : 'Sem regiões cadastradas'}</option>
                {(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select></Field>
              <Field label="Horário do pedido"><Select value={age} onChange={(e) => setAge(e.target.value as AgeBucket)}>
                {(Object.keys(AGE_BUCKET) as AgeBucket[]).map((k) => <option key={k} value={k}>{AGE_BUCKET[k]}</option>)}</Select></Field>
              <Field label="Pagamento"><Select value={pay} onChange={(e) => setPay(e.target.value)}>
                <option value="">Todos</option><option value="collect">A cobrar na entrega</option><option value="paid">Já pago</option>
                {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl label="Status do pedido" value={status} onChange={setStatus}
                options={[{ value: 'ready', label: `Prontos (${ready.length})` }, { value: 'preparing', label: `Em preparo (${pool.length - ready.length})` }, { value: 'all', label: 'Todos' }]} />
              {filtersOn && <Button variant="ghost" onClick={() => { setBairro(''); setZone(''); setAge('all'); setPay(''); setStatus('ready') }}>Limpar filtros</Button>}
            </div>

            {canManage && (byBairro.length > 0 || byZone.length > 0) && (
              <div className="rounded-card border border-line bg-stone-50 p-3" aria-label="Sugestões de agrupamento">
                <p className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4" aria-hidden />Sugestões de agrupamento</p>
                <p className="mt-0.5 text-xs text-stone-500">Pedidos prontos com o mesmo bairro ou região informados pelo cliente. Não usa distância nem GPS.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {byBairro.map((g) => (
                    <Button key={`b:${g.key}`} variant="secondary" onClick={() => pick(g.items.map((o) => o.id))}
                      aria-label={`Selecionar ${g.items.length} pedidos do bairro ${g.key}`}>Bairro {g.key} · {g.items.length}</Button>))}
                  {byZone.map((g) => (
                    <Button key={`z:${g.key}`} variant="secondary" onClick={() => pick(g.items.map((o) => o.id))}
                      aria-label={`Selecionar ${g.items.length} pedidos da região ${g.key}`}>Região {g.key} · {g.items.length}</Button>))}
                </div>
              </div>
            )}

            {loading ? <SkeletonList rows={3} label="Carregando pedidos…" />
              : orders.error && !orders.data ? <LoadError title="Não foi possível carregar os pedidos" message={orders.error} onRetry={retryAll} />
              : !shown.length ? (
              filtersOn && pool.length
                ? <Empty icon={PackageCheck} title="Nenhum pedido com estes filtros" action={<Button variant="secondary" onClick={() => { setBairro(''); setZone(''); setAge('all'); setPay(''); setStatus('ready') }}>Limpar filtros</Button>} />
                : <Empty icon={PackageCheck} title="Nenhum pedido pronto para sair">Quando a cozinha marcar um pedido de entrega como Pronto, ele aparece aqui para entrar numa saída.</Empty>
            ) : (
              <ul className="divide-y divide-stone-100" aria-label="Pedidos prontos para sair">
                {shown.map((o) => {
                  const isReady = o.status === 'ready'
                  const d = one(o)
                  const mins = minutesSince(o.created_at)
                  return (
                    <li key={o.id} className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
                      {canManage && isReady
                        ? <Checkbox label={<span className="font-semibold tabular">#{o.number}</span>} checked={sel.includes(o.id)}
                            onChange={(v) => (v ? pick([o.id]) : setSelected((x) => x.filter((y) => y !== o.id)))} />
                        : <span className="min-h-8 pt-1.5 font-semibold tabular">#{o.number}</span>}
                      <span className="min-w-44 flex-1">
                        {o.customer_name}
                        <span className="block text-xs text-stone-500">{stopAddress(o.address) || 'Sem endereço'}{o.zone_id && zoneName.get(o.zone_id) ? ` · região ${zoneName.get(o.zone_id)}` : ''}</span>
                        {o.notes?.trim() && <span className="block text-xs text-stone-700">Obs.: {o.notes.trim()}</span>}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge>
                        {d?.status === 'assigned' && <Badge tone="amber">Atribuído · {courierName(d.courier_id)}</Badge>}
                        <Badge tone={o.payment_status === 'paid' ? 'green' : 'stone'}>{o.payment_status === 'paid' ? 'Pago' : paymentLabel(o.payment_method)}</Badge>
                        <span className={cn('text-xs tabular', mins > 30 ? 'font-semibold text-danger-700' : 'text-stone-500')} title={`Pedido às ${hhmm(o.created_at)}`}>
                          {hhmm(o.created_at)} · há {mins} min</span>
                        <span className="text-xs text-stone-500 tabular">{dispatchCode(o.number)}</span>
                      </span>
                      <span className="w-20 text-right tabular">{money(o.total)}</span>
                    </li>
                  )
                })}
              </ul>
            )}

            {canManage && ready.length > 0 && (
              withLogin.length ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
                  <Button disabled={!sel.length} onClick={() => setReview({ ids: ready.filter((o) => sel.includes(o.id)).map((o) => o.id), courier: '' })}>
                    <Route className="size-4" aria-hidden />Revisar saída{sel.length ? ` (${sel.length})` : ''}</Button>
                  {sel.length > 0 && <Button variant="ghost" onClick={() => setSelected([])}>Limpar seleção</Button>}
                  <span className="text-xs text-stone-500">{sel.length} de até {maxStops} paradas selecionadas.</span>
                </div>
              ) : (
                <p className="border-t border-stone-100 pt-3 text-xs text-stone-500">
                  Para montar uma saída, o entregador precisa de login no ORDENA (é ele quem confere os pacotes pelo código do talão). Sem login, atribua um a um em <Link className="underline" to="../entregas">Entregas</Link>.
                </p>
              )
            )}
          </div>
        </Card>

        <Card title="Entregadores">
          {couriers.loading && !couriers.data ? <SkeletonList rows={2} label="Carregando entregadores…" />
            : couriers.error && !couriers.data ? <LoadError title="Não foi possível carregar os entregadores" message={couriers.error} onRetry={couriers.reload} />
            : !allCouriers.filter((c) => c.is_active).length
            ? <Empty icon={UserRound} title="Nenhum entregador ativo">Cadastre entregadores em <Link className="underline" to="../entregas">Entregas</Link>.</Empty> : (
              <ul className="divide-y divide-stone-100" aria-label="Situação dos entregadores">
                {allCouriers.filter((c) => c.is_active).map((c) => {
                  const st = stateOf(c.id)
                  return (
                    <li key={c.id} className="py-2 text-sm" aria-label={`${c.name}: ${st.label}`}>
                      <span className="flex items-center gap-2 font-medium"><Bike className="size-4 shrink-0 text-stone-500" aria-hidden />{c.name}</span>
                      <span className="mt-1 flex flex-wrap gap-1.5 pl-6">
                        <Badge tone={st.kind === 'free' ? 'green' : st.kind === 'assembling' ? 'amber' : 'sky'}>{st.label}</Badge>
                        {!!st.pending && <Badge tone="red">{plural(st.pending, 'pendência', 'pendências')}</Badge>}
                        {!c.tenant_user_id && <Badge>sem login · só avulsas</Badge>}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          <p className="mt-3 text-xs text-stone-500">
            Livre: sem saída na rua nem entrega avulsa em andamento. {allowNext ? 'Pela configuração da loja, dá para montar a próxima saída enquanto outra está na rua.' : 'Pela configuração da loja, a próxima saída só é montada quando a da rua terminar.'}
          </p>
        </Card>
      </div>

      {runs.error && !runs.data && (
        <Card title="Saídas">
          <LoadError title="Não foi possível carregar as saídas" message={runs.error} onRetry={retryAll} />
        </Card>
      )}

      {openRuns.length > 0 && (
        <Card title="Saídas em montagem">
          <div className="grid gap-4 lg:grid-cols-2">
            {openRuns.map(({ run: r }) => {
              const checked = r.stops.filter((x) => x.checked).length
              const all = r.stops.length > 0 && checked === r.stops.length
              const tot = runTotals(r.stops)
              const name = courierName(r.courier_id)
              return (
                <section key={r.id} aria-label={`${r.code ?? 'Saída'} de ${name}`} className="rounded-card border border-line bg-white p-4">
                  <header className="flex flex-wrap items-center gap-2">
                    <h3 className="flex-1 font-semibold"><span className="tabular">{r.code}</span> · {name}</h3>
                    <Badge tone={all ? 'teal' : 'amber'}>{runStage(r)}</Badge>
                    <Badge tone={all ? 'green' : 'stone'}>{checked} de {r.stops.length} conferidos</Badge>
                  </header>
                  <p className="mt-1 text-xs text-stone-500">Montada às {hhmm(r.created_at)}{r.created_by ? ` por ${memberName(r.created_by)}` : ''} · a cobrar <span className="tabular">{money(tot.collect)}</span>
                    {tot.change > 0 ? <> · troco a levar <span className="tabular">{money(tot.change)}</span></> : null}</p>
                  <SortableList as="ol" className="mt-3 divide-y divide-stone-100" items={stopsOf(r)} getId={(x) => x.delivery_id}
                    itemName={(x) => `pedido #${x.order.number}`} disabled={!canManage || !!busy}
                    onReorder={(next) => reorderRun(r, next.map((x) => x.order.id))}
                    itemProps={(x, i) => ({ 'aria-label': `Parada ${runOrder[r.id] ? i + 1 : x.position}: pedido #${x.order.number}`, className: 'flex flex-wrap items-center gap-2 py-2 text-sm' })}>
                    {(x, i, drag) => (<>
                        {canManage && r.stops.length > 1 && drag.handle({ label: `Arrastar o pedido #${x.order.number} para mudar a ordem` })}
                        <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{runOrder[r.id] ? i + 1 : x.position}</span>
                        <span className="min-w-36 flex-1"><span className="font-semibold tabular">#{x.order.number}</span> · {x.order.customer_name}
                          <span className="block text-xs text-stone-500">{stopAddress(x.order.address)}</span></span>
                        <Badge tone={x.checked ? 'green' : 'stone'}>{x.checked ? 'Conferido' : 'A conferir'}</Badge>
                        {canManage && (
                          <span className="flex">
                            <IconButton label={`Subir o pedido #${x.order.number}`} icon={ArrowUp} disabled={i === 0 || !!busy} onClick={() => move(r, i, -1)} />
                            <IconButton label={`Descer o pedido #${x.order.number}`} icon={ArrowDown} disabled={i === r.stops.length - 1 || !!busy} onClick={() => move(r, i, 1)} />
                            <IconButton label={`Tirar o pedido #${x.order.number} da saída`} icon={X} disabled={!!busy} onClick={() => removeStop(r, x)} />
                          </span>
                        )}
                    </>)}
                  </SortableList>
                  <footer className="mt-3 flex flex-wrap gap-2 border-t border-stone-100 pt-3">
                    {canManage && <Button disabled={!all || blocked(`${r.id}:dispatch`)} loading={busy === `${r.id}:dispatch`} onClick={() => storeDispatch(r)}
                      title={all ? undefined : 'O entregador precisa conferir todos os pacotes antes'}><CheckCircle2 className="size-4" aria-hidden />Despachar pela loja</Button>}
                    <Button variant="secondary" onClick={() => printSheet(r)}><Printer className="size-4" aria-hidden />Imprimir folha</Button>
                    {canManage && <Button variant="secondary" onClick={() => setSwap({ run: r, courier: '' })}><RefreshCw className="size-4" aria-hidden />Trocar entregador</Button>}
                    {canManage && <Button variant="ghost" className="text-danger-700" loading={busy === `${r.id}:cancel`} disabled={blocked(`${r.id}:cancel`)} onClick={() => cancelRun(r)}>Desfazer saída</Button>}
                  </footer>
                  <p className="mt-2 text-xs text-stone-500">
                    {all ? 'Tudo conferido: o entregador confirma a saída no celular, ou a loja despacha por aqui.'
                      : 'O entregador confere cada pacote pelo código do talão (ou QR) no celular. O despacho só libera com tudo conferido.'}
                  </p>
                </section>
              )
            })}
          </div>
        </Card>
      )}

      {outRuns.length > 0 && (
        <Card title="Na rua e pendências">
          <div className="grid gap-4 lg:grid-cols-2">
            {outRuns.map(({ run: r }) => {
              const name = courierName(r.courier_id)
              const pend = r.stops.filter(stopPending)
              const tot = runTotals(r.stops)
              return (
                <section key={r.id} aria-label={`${r.code ?? 'Saída'} de ${name}`} className={cn('rounded-card border bg-white p-4', pend.length ? 'border-danger-200' : 'border-line')}>
                  <header className="flex flex-wrap items-center gap-2">
                    <h3 className="flex-1 font-semibold"><span className="tabular">{r.code}</span> · {name}</h3>
                    <Badge tone={r.status === 'partial' ? 'red' : 'sky'}>{runStage(r)}</Badge>
                    {pend.length > 0 && <Badge tone="red">{plural(pend.length, 'pendência', 'pendências')}</Badge>}
                  </header>
                  <p className="mt-1 text-xs text-stone-500">
                    Saiu às {hhmm(r.dispatched_at)} · despachada {r.dispatch_channel === 'store' ? `pela loja (${memberName(r.dispatched_by)})` : 'pelo entregador'} · a cobrar <span className="tabular">{money(tot.collect)}</span>
                  </p>
                  <ol className="mt-3 divide-y divide-stone-100">
                    {r.stops.map((x) => {
                      const st = DELIVERY_STATUS[x.status]
                      const phone = x.order.customer_phone ?? ''
                      const seen = (notices.data ?? []).filter((n) => n.run_id === r.id && n.order_id === x.order.id).length
                      const pending = stopPending(x)
                      return (
                        <li key={x.delivery_id} aria-label={`Parada ${x.position}: pedido #${x.order.number}`} className="py-2 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{x.position}</span>
                            <span className="min-w-36 flex-1"><span className="font-semibold tabular">#{x.order.number}</span> · {x.order.customer_name}
                              <span className="block text-xs text-stone-500">{stopAddress(x.order.address)}</span></span>
                            <Badge tone={x.order.status === 'cancelled' ? 'stone' : st?.tone ?? 'stone'}>{x.order.status === 'cancelled' && x.status !== 'cancelled' ? 'Pedido cancelado' : st?.label ?? x.status}</Badge>
                            {x.occurrence && <Badge tone="red">{OCCURRENCE[x.occurrence]}</Badge>}
                            {x.status === 'picked_up' && isValidWhatsapp(phone) && (
                              <a className="inline-flex min-h-9 items-center gap-1 rounded-control border border-line px-2.5 text-xs font-medium hover:bg-stone-50"
                                href={whatsappUrl(phone, runNoticeMessage(x.order.customer_name, x.order.number, x.position, r.stops.length, t.tenant.name))}
                                onClick={() => notice(r, x)} target="_blank" rel="noreferrer" aria-label={`Avisar o cliente do pedido #${x.order.number} pelo WhatsApp`}>
                                <MessageCircle className="size-4" aria-hidden />{seen ? `Avisado (${seen}×)` : 'Avisar'}
                              </a>
                            )}
                          </div>
                          {pending && canManage && (
                            <div className="mt-2 flex flex-wrap gap-2 pl-9" role="group" aria-label={`Resolver o pedido #${x.order.number}`}>
                              <Button variant="secondary" onClick={() => setResolve({ kind: 'retry', run: r, stop: x, courier: r.courier_id ?? '', note: '' })}>
                                <RefreshCw className="size-4" aria-hidden />Nova tentativa</Button>
                              {t.can('orders.edit') && <Button variant="secondary" loading={busy === `${x.delivery_id}:return`} disabled={blocked(`${x.delivery_id}:return`)} onClick={() => returnStop(r, x)}>
                                <Undo2 className="size-4" aria-hidden />Voltar para a loja</Button>}
                              {t.can('orders.cancel') && <Button variant="ghost" className="text-danger-700" onClick={() => setResolve({ kind: 'cancel', run: r, stop: x, courier: '', note: '' })}>
                                <XCircle className="size-4" aria-hidden />Cancelar pedido</Button>}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                  <footer className="mt-3 flex flex-wrap gap-2 border-t border-stone-100 pt-3">
                    <Button variant="secondary" onClick={() => printSheet(r)}><Printer className="size-4" aria-hidden />Reimprimir folha</Button>
                  </footer>
                  <p className="mt-2 text-xs text-stone-500">
                    {pend.length ? 'A saída só é concluída quando cada parada não entregue for resolvida.' : 'O entregador marca Entregue ou Não entregue em cada parada. Avise cada cliente pelo WhatsApp.'}
                  </p>
                </section>
              )
            })}
          </div>
        </Card>
      )}

      <Card title="Concluídas hoje">
        {closed.loading && !closed.data ? <SkeletonList rows={2} label="Carregando saídas concluídas…" />
          : closed.error && !closed.data ? <LoadError title="Não foi possível carregar as saídas concluídas" message={closed.error} onRetry={closed.reload} />
          : !closed.data?.length
          ? <Empty icon={Route} title="Nenhuma saída concluída hoje">As saídas aparecem aqui quando todas as paradas forem entregues ou resolvidas.</Empty> : (
            <Table head={['Saída', 'Entregador', 'Paradas', 'Saiu', 'Concluída', 'Despacho', '']}>
              {closed.data.map((row) => {
                const r = toRun(row)
                const n = (k: string) => r.stops.filter((x) => x.status === k).length
                const detail = [n('delivered') && plural(n('delivered'), 'entregue', 'entregues'), n('failed') && plural(n('failed'), 'não entregue', 'não entregues'),
                  n('cancelled') && plural(n('cancelled'), 'cancelada', 'canceladas')].filter(Boolean).join(' · ')
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-3 py-2 font-semibold tabular">{r.code}</td>
                    <td className="px-3 py-2">{courierName(r.courier_id)}</td>
                    <td className="px-3 py-2"><span className="tabular">{r.stops.length}</span>{detail && <span className="block text-xs text-stone-500">{detail}</span>}</td>
                    <td className="px-3 py-2 tabular">{hhmm(r.dispatched_at)}</td>
                    <td className="px-3 py-2 tabular">{hhmm(r.closed_at)}</td>
                    <td className="px-3 py-2">{r.dispatch_channel === 'store' ? `Loja · ${memberName(r.dispatched_by)}` : r.dispatch_channel === 'courier' ? 'Entregador' : '—'}</td>
                    <td className="px-3 py-2 text-right"><IconButton label={`Reimprimir a folha da ${r.code ?? 'saída'}`} icon={Printer} onClick={() => printSheet(r)} /></td>
                  </tr>
                )
              })}
            </Table>
          )}
      </Card>

      {review && (
        <Modal open wide onClose={() => setReview(null)} title="Revisar saída"
          footer={<><Button variant="secondary" onClick={() => setReview(null)}>Voltar</Button>
            <Button loading={busy === 'review'} disabled={blocked('review') || !review.courier || !reviewOrders.length || reviewTotal > maxStops || reviewBlocked} onClick={confirmReview}>
              <Route className="size-4" aria-hidden />{reviewOpen ? `Adicionar à ${reviewOpen.run.code ?? 'saída'}` : 'Criar saída'}</Button></>}>
          <Field label="Entregador da saída">
            <Select value={review.courier} onChange={(e) => setReview({ ...review, courier: e.target.value })}>
              <option value="">Escolha o entregador…</option>
              {withLogin.map((c) => <option key={c.id} value={c.id}>{c.name} · {stateOf(c.id).label}</option>)}
            </Select>
          </Field>
          {reviewOpen && <Alert tone="info">{courierName(review.courier)} já tem a {reviewOpen.run.code} em montagem ({plural(reviewOpen.run.stops.length, 'parada', 'paradas')}): os pedidos entram no fim dela.</Alert>}
          {reviewBlocked && <Alert tone="warning">{courierName(review.courier)} está com uma saída na rua. Pela configuração da loja, a próxima só é montada quando ela terminar.</Alert>}
          {reviewTotal > maxStops && <Alert tone="warning">Uma saída tem no máximo {maxStops} paradas (configuração da loja). Tire {reviewTotal - maxStops} da seleção.</Alert>}
          <SortableList as="ol" className="divide-y divide-stone-100 rounded-card border border-line" label="Ordem das paradas"
            items={reviewOrders} getId={(o) => o.id} itemName={(o) => `pedido #${o.number}`}
            onReorder={(next) => setReview({ ...review, ids: next.map((o) => o.id) })}
            itemProps={() => ({ className: 'flex flex-wrap items-center gap-2 px-3 py-2 text-sm' })}>
            {(o, i, drag) => (<>
                {reviewOrders.length > 1 && drag.handle({ label: `Arrastar o pedido #${o.number} para mudar a ordem` })}
                <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{(reviewOpen?.run.stops.length ?? 0) + i + 1}</span>
                <span className="min-w-36 flex-1"><span className="font-semibold tabular">#{o.number}</span> · {o.customer_name}
                  <span className="block text-xs text-stone-500">{stopAddress(o.address)}</span></span>
                <span className="text-xs text-stone-500 tabular">{dispatchCode(o.number)}</span>
                <span className="w-20 text-right tabular">{money(o.total)}</span>
                <span className="flex">
                  <IconButton label={`Subir o pedido #${o.number}`} icon={ArrowUp} disabled={i === 0} onClick={() => setReview({ ...review, ids: swapAt(review.ids, i, i - 1) })} />
                  <IconButton label={`Descer o pedido #${o.number}`} icon={ArrowDown} disabled={i === reviewOrders.length - 1} onClick={() => setReview({ ...review, ids: swapAt(review.ids, i, i + 1) })} />
                  <IconButton label={`Tirar o pedido #${o.number} da revisão`} icon={X} onClick={() => setReview({ ...review, ids: review.ids.filter((x) => x !== o.id) })} />
                </span>
            </>)}
          </SortableList>
          {(() => {
            const tot = runTotals(reviewOrders.map((o, i) => ({ delivery_id: o.id, position: i + 1, status: 'assigned', checked: false, code: dispatchCode(o.number), order: o })))
            return <p className="text-sm">{plural(tot.stops, 'parada', 'paradas')} · a cobrar <span className="tabular font-semibold">{money(tot.collect)}</span>
              {tot.cash > 0 && <> · em dinheiro <span className="tabular">{money(tot.cash)}</span></>}{tot.change > 0 && <> · troco a levar <span className="tabular">{money(tot.change)}</span></>}</p>
          })()}
          <p className="text-xs text-stone-500">A ordem é a sua (sem GPS). Depois de criada, o entregador confere cada pacote pelo código do talão e a saída pode ser despachada.</p>
        </Modal>
      )}

      {swap && (
        <Modal open onClose={() => setSwap(null)} title={`Trocar entregador da ${swap.run.code ?? 'saída'}`}
          footer={<><Button variant="secondary" onClick={() => setSwap(null)}>Voltar</Button>
            <Button loading={busy === 'swap'} disabled={blocked('swap') || !swap.courier} onClick={confirmSwap}>Trocar entregador</Button></>}>
          <p className="text-sm">Hoje com <strong>{courierName(swap.run.courier_id)}</strong>. A troca só vale antes da saída.</p>
          <Field label="Novo entregador">
            <Select value={swap.courier} onChange={(e) => setSwap({ ...swap, courier: e.target.value })}>
              <option value="">Escolha…</option>
              {withLogin.filter((c) => c.id !== swap.run.courier_id).map((c) => <option key={c.id} value={c.id}>{c.name} · {stateOf(c.id).label}</option>)}
            </Select>
          </Field>
          <Alert tone="warning">A conferência recomeça: o novo entregador confere os pacotes de novo pelo código do talão.</Alert>
        </Modal>
      )}

      {resolve && (
        <Modal open onClose={() => setResolve(null)} title={resolve.kind === 'retry' ? `Nova tentativa do pedido #${resolve.stop.order.number}` : `Cancelar o pedido #${resolve.stop.order.number}?`}
          footer={<><Button variant="secondary" onClick={() => setResolve(null)}>Voltar</Button>
            <Button variant={resolve.kind === 'cancel' ? 'danger' : 'primary'} loading={busy === 'resolve'} disabled={blocked('resolve')} onClick={confirmResolve}>
              {resolve.kind === 'retry' ? 'Confirmar nova tentativa' : 'Cancelar pedido'}</Button></>}>
          {resolve.stop.occurrence && <p className="text-sm">Ocorrência: <strong>{OCCURRENCE[resolve.stop.occurrence]}</strong> às {hhmm(resolve.stop.occurrence_at)}.</p>}
          {resolve.kind === 'retry' ? (
            <>
              <Field label="Entregador da nova tentativa">
                <Select value={resolve.courier} onChange={(e) => setResolve({ ...resolve, courier: e.target.value })}>
                  {allCouriers.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name} · {stateOf(c.id).label}</option>)}
                </Select>
              </Field>
              <p className="text-xs text-stone-500">A parada continua na {resolve.run.code} e volta para "Atribuída". A saída só é concluída depois desta entrega.</p>
            </>
          ) : (
            <>
              <Field label="Motivo do cancelamento (opcional)">
                <Textarea maxLength={300} value={resolve.note} onChange={(e) => setResolve({ ...resolve, note: e.target.value })}
                  placeholder={`Cancelado após ocorrência na entrega (${resolve.run.code})`} />
              </Field>
              <Alert tone="danger">O pedido é cancelado de vez e o cliente deixa de vê-lo em andamento. Isso não pode ser desfeito por aqui.</Alert>
            </>
          )}
        </Modal>
      )}
    </div>
  )
}

function swapAt<T>(arr: T[], i: number, j: number): T[] {
  if (j < 0 || j >= arr.length) return arr
  const a = [...arr]
  ;[a[i], a[j]] = [a[j], a[i]]
  return a
}

/** Bairros distintos (sem acento/caixa), na forma em que apareceram primeiro, em ordem alfabética. */
function groupKeys(values: string[]): { key: string; label: string }[] {
  const m = new Map<string, string>()
  for (const v of values) { const k = norm(v); if (k && !m.has(k)) m.set(k, v.trim()) }
  return [...m.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
}
