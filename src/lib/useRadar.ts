// Dados do Radar (ORDENA Insight), lidos direto das tabelas com a sessão de quem está no painel:
// a RLS do Supabase é quem garante a loja e a permissão (orders.view / products.view). Além disso, toda
// consulta filtra pela loja aberta (tenant_id) e só roda se o perfil e o plano liberam aquela parte.
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useTenant } from './tenant'
import { useData } from './useData'
import { shiftWindow, todayIn } from './shiftReport'
import { queueOldestFirst } from './orderQueue'
import { buildAlerts, daySummary, lateOrders, OPEN_STATUSES, productIssues, type DayOrder, type RadarOrder, type RadarProduct } from './radar'

const PAGE = 1000
const TICK_MS = 30_000 // o atraso cresce com o relógio: recalcula sem ir ao servidor
const PRODUCTS_REFRESH_MS = 60_000 // produtos não estão no tempo real: confere a cada minuto e ao voltar para a aba
const empty = { data: null, error: null }

export function useRadar(opt: { day?: boolean } = {}) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const canOrders = t.can('orders.view')
  const canProducts = t.can('products.view')
  const inventory = t.hasFeature('inventory_management')
  const wantDay = opt.day !== false && canOrders
  const [now, setNow] = useState(() => Date.now())

  // tempo configurado: o mesmo da fila de Pedidos (loja e regiões de entrega)
  const eta = useData<{ store: number | null; zones: Record<string, number | null> }>(async () => {
    if (!canOrders) return empty
    const [s, z] = await Promise.all([
      supabase.from('tenant_settings').select('estimated_minutes').eq('tenant_id', tid).maybeSingle(),
      supabase.from('delivery_zones').select('id, estimated_minutes').eq('tenant_id', tid)])
    if (s.error || z.error) return { data: null, error: s.error ?? z.error }
    return { data: { store: s.data?.estimated_minutes ?? null, zones: Object.fromEntries((z.data ?? []).map((r) => [r.id, r.estimated_minutes])) }, error: null }
  }, [tid, canOrders])

  // Os 500 em andamento MAIS RECENTES (pedidos antigos sem finalizar não escondem os novos), na ordem de chegada.
  const open = useData<RadarOrder[]>(async () => {
    if (!canOrders) return empty
    const r = await supabase.from('orders').select('id, number, status, fulfillment, zone_id, created_at').eq('tenant_id', tid)
      .in('status', [...OPEN_STATUSES]).order('created_at', { ascending: false }).limit(500)
    return { data: r.data ? queueOldestFirst(r.data) : r.data, error: r.error }
  }, [tid, canOrders])

  const tz = useData<{ timezone: string }>(() => wantDay
    ? supabase.from('tenants').select('timezone').eq('id', tid).single() : Promise.resolve(empty), [tid, wantDay])
  const timeZone = tz.data?.timezone ?? 'America/Sao_Paulo'
  const today = todayIn(timeZone, now)
  const win = useMemo(() => shiftWindow(today, timeZone), [today, timeZone])
  const day = useData<DayOrder[]>(async () => {
    if (!wantDay || tz.loading) return empty
    const all: DayOrder[] = []
    for (let page = 0; page < 20; page++) {
      const r = await supabase.from('orders').select('status, total, created_at, order_items(product_id, combo_id, name, quantity)')
        .eq('tenant_id', tid).gte('created_at', win.from).lt('created_at', win.to).order('created_at').range(page * PAGE, page * PAGE + PAGE - 1)
      if (r.error) return { data: null, error: r.error }
      all.push(...(r.data as DayOrder[]))
      if ((r.data ?? []).length < PAGE) break
    }
    return { data: all, error: null }
  }, [tid, wantDay, win.from, win.to, tz.loading])

  const products = useData<RadarProduct[]>(() => canProducts
    ? supabase.from('products').select('id, name, description, price, image_path, is_active, sold_out_until, track_stock, stock_qty, product_addon_groups(min_select, product_addons(price, is_active))')
      .eq('tenant_id', tid).order('name').limit(2000)
    : Promise.resolve(empty), [tid, canProducts])

  // atualização sem recarregar a página: pedidos em tempo real (a RLS filtra o que chega), produtos a cada minuto
  const reloads = useRef({ open: open.reload, day: day.reload, products: products.reload })
  useEffect(() => { reloads.current = { open: open.reload, day: day.reload, products: products.reload } })
  useEffect(() => {
    if (!canOrders) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => { void reloads.current.open(); if (wantDay) void reloads.current.day() }, 800) }
    const ch = supabase.channel(`radar-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, refresh)
      .on('system', {}, (p: { extension?: string; status?: string }) => { if (p?.extension === 'postgres_changes' && p.status === 'ok') refresh() })
      .subscribe()
    return () => { clearTimeout(timer); void supabase.removeChannel(ch) }
  }, [tid, canOrders, wantDay])
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), TICK_MS)
    const poll = canProducts ? setInterval(() => { void reloads.current.products() }, PRODUCTS_REFRESH_MS) : undefined
    const onFocus = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); if (canProducts) void reloads.current.products() } }
    document.addEventListener('visibilitychange', onFocus)
    return () => { clearInterval(tick); clearInterval(poll); document.removeEventListener('visibilitychange', onFocus) }
  }, [canProducts])

  const late = useMemo(() => (canOrders && open.data && eta.data ? lateOrders(open.data, now, eta.data.store, eta.data.zones) : null),
    [canOrders, open.data, eta.data, now])
  const issues = useMemo(() => (canProducts && products.data ? productIssues(products.data, now, { inventory }) : null),
    [canProducts, products.data, now, inventory])
  const summary = useMemo(() => (wantDay && day.data ? daySummary(day.data) : null), [wantDay, day.data])
  const alerts = useMemo(() => buildAlerts(late, issues), [late, issues])

  const loading = (canOrders && (open.loading || eta.loading) && !late) || (canProducts && products.loading && !issues)
    || (wantDay && day.loading && !summary)
  const errors = [canOrders && (open.error || eta.error), canProducts && products.error, wantDay && (day.error || tz.error)].filter(Boolean) as string[]
  // hora da última leitura bem-sucedida: muda quando chega dado novo de qualquer consulta
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as dependências são o gatilho (cada leitura entrega um objeto novo)
  const fetchedAt = useMemo(() => new Date(), [open.data, products.data, day.data])
  const stamp = !loading && !errors.length && (late || issues || summary) ? fetchedAt : null

  const reload = async () => {
    setNow(Date.now())
    await Promise.all([canOrders && open.reload(), canOrders && eta.reload(), canProducts && products.reload(), wantDay && day.reload()])
  }
  return { canOrders, canProducts, open: open.data, late, issues, summary, alerts, loading, error: errors[0] ?? null, stamp, reload,
    productsTotal: products.data?.length ?? 0 }
}
