import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Banknote, Bike, CheckCircle2, Circle, Copy, Map as MapIcon, MessageSquareWarning, Navigation, PackageCheck, Phone, Route, ScanLine, Search } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, DELIVERY_STATUS, money, PAYMENT_METHODS } from '@/lib/format'
import { fmtPhone, telHref } from '@/lib/ticket'
import { changeToBring } from '@/lib/orderQueue'
import { Alert, Badge, Button, buttonClass, cn, Empty, Field, Input, Modal, PageHeader, SkeletonList, Textarea, useToast } from '@/components/ui'
import { CHECK_PARAM, orderedStops, parseDispatchCode, stopAddress, type Occurrence, type Run, type RunStop } from '@/lib/dispatch'
import {
  addressProblemText, checkStopAddress, composeRoutes, COURIER_RUN_STATUS, googleMapsUrl, lookupStop, OCCURRENCE_OPTIONS, routeProgressText,
  routeSummary, sameLocalDay, stopActive, stopOutcome, wazeUrl, type MyDelivery, type MyDeliveryLink, type MyRunRow, type StoreArea,
} from '@/lib/courierRoute'
import { FeatureGate, useAction } from '@/components/gates'

export default function CourierPanel() {
  return <FeatureGate feature="delivery_management" permission="deliveries.update_own"><CourierInner /></FeatureGate>
}

interface CourierData { deliveries: MyDelivery[]; links: MyDeliveryLink[]; runs: MyRunRow[] }
const hm = (v?: string | null) => (v ? new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '')
const stopDomId = (id: string) => `parada-${id}`

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* sem permissão: cai no método antigo */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select()
    const ok = document.execCommand('copy'); ta.remove(); return ok
  } catch { return false }
}

function CourierInner() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const run = useAction()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  // Tudo o que o entregador lê: as próprias entregas (com o pedido), os vínculos com a saída e as saídas dele (RLS).
  const { data, loading, error, reload } = useData<CourierData>(async () => {
    const d = await supabase.rpc('courier_my_deliveries', { p_tenant: tid })
    if (d.error) return { data: null, error: d.error }
    const deliveries = (d.data ?? []) as MyDelivery[]
    const ids = deliveries.map((x) => x.id)
    const l = ids.length ? await supabase.from('deliveries').select('id, run_id, run_position, checked_at, occurrence, occurrence_at, picked_up_at').in('id', ids) : { data: [], error: null }
    if (l.error) return { data: null, error: l.error }
    const runIds = [...new Set(((l.data ?? []) as MyDeliveryLink[]).map((x) => x.run_id).filter((x): x is string => !!x))]
    const r = runIds.length ? await supabase.from('delivery_runs').select('id, code, status, created_at, dispatched_at, closed_at, dispatch_channel').in('id', runIds) : { data: [], error: null }
    if (r.error) return { data: null, error: r.error }
    return { data: { deliveries, links: (l.data ?? []) as MyDeliveryLink[], runs: (r.data ?? []) as MyRunRow[] }, error: null }
  }, [tid])
  // cidade/UF da loja completam o endereço do pedido para o app de mapas (o checkout não pede cidade)
  const area = useData<StoreArea>(() => supabase.from('tenant_settings').select('city, state').eq('tenant_id', tid).maybeSingle(), [tid])
  useEffect(() => {
    // RLS: o entregador só recebe eventos das próprias entregas e saídas
    const ch = supabase.channel(`courier-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${tid}` }, () => { reload() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_runs', filter: `tenant_id=eq.${tid}` }, () => { reload() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tid, reload])

  const { runs, singles } = composeRoutes(data?.deliveries ?? [], data?.links ?? [], data?.runs ?? [])
  const building = runs.find((r) => r.status === 'open')
  const routes = runs.filter((r) => (r.status === 'dispatched' || r.status === 'partial') && r.stops.some(stopActive))
    .sort((a, b) => Number(b.status === 'dispatched') - Number(a.status === 'dispatched') || (a.dispatched_at ?? '').localeCompare(b.dispatched_at ?? ''))
  const onStreet = runs.some((r) => r.status === 'dispatched')
  const finished = runs.filter((r) => !routes.includes(r) && r.status !== 'open' && sameLocalDay(r.closed_at ?? r.dispatched_at ?? r.created_at))
  const openSingles = singles.filter((d) => stopActive(d))
  const inRuns = new Set(runs.flatMap((r) => r.stops.map((s) => s.delivery_id)))
  const done = (data?.deliveries ?? []).filter((d) => !stopActive(d) && !inRuns.has(d.id))
  const activeCount = routes.reduce((n, r) => n + r.stops.filter(stopActive).length, 0) + openSingles.length

  // ---- código do talão / QR: confere (saída em montagem) ou abre a parada (rota) ------------------
  const [checkReq, setCheckReq] = useState<{ code: string; seq: number } | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const handled = useRef<string | null>(null)
  function openByCode(value: string): boolean {
    const found = lookupStop(value, runs, openSingles.map((d) => ({ id: d.id, number: d.order.number })))
    if (found.kind === 'invalid') { toast('Código inválido: confira os números do talão', 'error'); return false }
    if (found.kind === 'check') { setCheckReq({ code: value.trim(), seq: Date.now() }); return true }
    if (found.kind === 'missing') { toast(building ? 'Este pacote não está na sua saída' : `O pedido #${found.number} não está nas suas entregas`, 'error'); return false }
    if (found.kind === 'single') { setFocus(found.deliveryId); toast(`Pedido #${found.number}: entrega avulsa`); return true }
    const { stop, run: r } = found
    setFocus(stop.delivery_id)
    toast(stopActive(stop) ? `${r.code ?? 'Saída'} · parada ${stop.position} de ${r.stops.length}: pedido #${found.number}` : `Pedido #${found.number}: ${stopOutcome(stop)}`)
    return true
  }
  const fromQr = params.get(CHECK_PARAM)
  useEffect(() => {
    if (!fromQr || !data || handled.current === fromQr) return
    handled.current = fromQr
    const next = new URLSearchParams(params); next.delete(CHECK_PARAM); setParams(next, { replace: true })
    openByCode(fromQr)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromQr, data])
  useEffect(() => {
    if (!focus) return
    const el = document.getElementById(stopDomId(focus))
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }) }
    const h = setTimeout(() => setFocus(null), 5000)
    return () => clearTimeout(h)
  }, [focus])

  // ---- ações da parada ----------------------------------------------------------------------------
  const update = async (id: string, status: string, msg: string) => { await run(() => supabase.rpc('courier_update_delivery', { p_delivery: id, p_status: status }), msg); reload() }
  const [occ, setOcc] = useState<{ id: string; number: number; reason: Occurrence | null; note: string } | null>(null)
  const [saving, setSaving] = useState(false)
  async function saveOccurrence() {
    if (!occ?.reason || saving) return
    setSaving(true)
    try {
      const label = OCCURRENCE_OPTIONS.find((o) => o.key === occ.reason)?.label
      const r = await run(() => supabase.rpc('courier_report_occurrence', { p_delivery: occ.id, p_reason: occ.reason, p_note: occ.note.trim() || null }),
        `Pedido #${occ.number}: não entregue (${label}). A loja decide o próximo passo.`)
      if (r !== undefined) setOcc(null)
    } finally { setSaving(false); reload() }
  }
  const needsNote = occ?.reason === 'delivery_problem' && occ.note.trim().length < 3
  const stopProps = { area: area.data ?? {}, focus, onUpdate: update, onFail: (id: string, number: number) => setOcc({ id, number, reason: null, note: '' }) }

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Minhas entregas" subtitle={activeCount ? `${activeCount} em andamento` : undefined} />
      {building && <RunCheck run={building} tenantId={tid} blocked={onStreet} request={checkReq} onChanged={reload} />}
      {(routes.length > 0 || openSingles.length > 0) && <FindStop onFind={openByCode} />}
      {loading && !data ? <SkeletonList rows={2} label="Carregando suas entregas…" />
        : error && !data ? <Empty title="Não foi possível carregar suas entregas" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
        : !routes.length && !openSingles.length ? (building ? null : <Empty icon={Bike} title="Nenhuma entrega atribuída a você">Quando a loja passar uma entrega para você, ela aparece aqui na hora.</Empty>)
        : (
          <>
            {routes.length > 0 && (
              <section aria-labelledby="minhas-rotas" className="space-y-6">
                <h2 id="minhas-rotas" className="sr-only">Minhas rotas</h2>
                {routes.map((r) => <RouteCard key={r.id} run={r} {...stopProps} />)}
              </section>
            )}
            {openSingles.length > 0 && (
              <section aria-labelledby="avulsas" className={cn(routes.length > 0 && 'mt-8')}>
                {routes.length > 0 && <h2 id="avulsas" className="mb-2 text-sm font-semibold text-stone-700">Entregas avulsas</h2>}
                <ul className="space-y-4">
                  {openSingles.map((d) => <StopCard key={d.id} id={d.id} status={d.status} order={{ id: d.id, ...d.order }} {...stopProps} />)}
                </ul>
              </section>
            )}
          </>
        )}
      {finished.length > 0 && (
        <section className="mt-8" aria-labelledby="rotas-concluidas">
          <h2 id="rotas-concluidas" className="mb-2 text-sm font-semibold text-stone-700">Rotas de hoje encerradas</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-white text-sm">
            {finished.map((r) => {
              const s = routeSummary(r.stops)
              return (
                <li key={r.id} aria-label={`${r.code ?? 'Saída'}: ${COURIER_RUN_STATUS[r.status]}`} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2"><span className="font-semibold tabular">{r.code ?? 'Saída'}</span>
                    <Badge tone={r.status === 'closed' ? 'green' : r.status === 'partial' ? 'amber' : 'stone'}>{COURIER_RUN_STATUS[r.status]}</Badge></div>
                  <p className="mt-0.5 text-stone-600">{s.total} {s.total === 1 ? 'pedido' : 'pedidos'} · {routeProgressText(s)}</p>
                  <p className="text-stone-500 tabular">{[r.dispatched_at && `saiu ${hm(r.dispatched_at)}`, r.closed_at && `encerrada ${hm(r.closed_at)}`].filter(Boolean).join(' · ')}</p>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {done.length > 0 && (
        <section className="mt-8" aria-labelledby="recentes">
          <h2 id="recentes" className="mb-2 text-sm font-semibold text-stone-700">Recentes</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-white text-sm">
            {done.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-3">
                <span className="flex items-center gap-2"><span className="font-semibold tabular">#{d.order.number}</span>
                  <Badge tone={DELIVERY_STATUS[d.status]?.tone}>{DELIVERY_STATUS[d.status]?.label ?? 'Encerrada'}</Badge></span>
                <span className="text-stone-500 tabular">{dateTime(d.delivered_at ?? d.assigned_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {occ && (
        <Modal open onClose={() => setOcc(null)} title={`Não entregue: pedido #${occ.number}`}
          footer={<>
            <Button variant="secondary" className="h-12" onClick={() => setOcc(null)}>Voltar</Button>
            <Button variant="danger" className="h-12" disabled={!occ.reason || needsNote} loading={saving} onClick={saveOccurrence}>Registrar ocorrência</Button>
          </>}>
          <p className="text-sm text-stone-600">Escolha o motivo. A entrega sai da sua lista e a loja decide: nova tentativa, voltar para a loja ou cancelar.</p>
          <fieldset>
            <legend className="sr-only">Motivo</legend>
            <div role="radiogroup" aria-label="Motivo da ocorrência" className="grid gap-2">
              {OCCURRENCE_OPTIONS.map((o) => {
                const on = occ.reason === o.key
                return (
                  <button key={o.key} type="button" role="radio" aria-checked={on} onClick={() => setOcc({ ...occ, reason: o.key })}
                    className={cn('flex min-h-14 items-center gap-3 rounded-control border-2 px-4 py-2 text-left transition-colors',
                      on ? 'border-danger-600 bg-danger-50' : 'border-line bg-white active:bg-stone-50')}>
                    {on ? <CheckCircle2 className="size-6 shrink-0 text-danger-700" aria-hidden /> : <Circle className="size-6 shrink-0 text-stone-300" aria-hidden />}
                    <span><span className="block text-base font-semibold">{o.label}</span><span className="block text-sm text-stone-600">{o.hint}</span></span>
                  </button>
                )
              })}
            </div>
          </fieldset>
          <Field label={occ.reason === 'delivery_problem' ? 'O que aconteceu? (obrigatório)' : 'Observação (opcional)'}>
            <Textarea maxLength={300} value={occ.note} onChange={(e) => setOcc({ ...occ, note: e.target.value })}
              placeholder={occ.reason === 'wrong_address' ? 'Ex.: o número não existe' : 'Ex.: toquei 3 vezes e liguei'} />
          </Field>
        </Modal>
      )}
    </div>
  )
}

/** Abrir a parada pelo código do talão (o QR faz o mesmo pelo link). */
function FindStop({ onFind }: { onFind: (code: string) => boolean }) {
  const [code, setCode] = useState('')
  function submit(e: FormEvent) { e.preventDefault(); if (code.trim() && onFind(code)) setCode('') }
  return (
    <form onSubmit={submit} className="mb-4 flex gap-2" aria-label="Abrir parada pelo código">
      <Input aria-label="Código do talão da parada" placeholder="Código do talão" inputMode="numeric" autoComplete="off" enterKeyHint="search"
        className="min-h-12 flex-1 text-base tabular" value={code} onChange={(e) => setCode(e.target.value)} />
      <Button type="submit" variant="secondary" className="h-12" disabled={!code.trim()}><Search className="size-5" aria-hidden />Abrir parada</Button>
    </form>
  )
}

interface StopActions { area: StoreArea; focus: string | null; onUpdate: (id: string, status: string, msg: string) => void; onFail: (id: string, number: number) => void }

/** Saída na rua (ou parcialmente concluída com parada de volta para o entregador): cabeçalho e paradas na ordem da loja. */
function RouteCard({ run: r, ...actions }: { run: Run } & StopActions) {
  const s = routeSummary(r.stops)
  const stops = orderedStops(r.stops)
  const title = r.code ?? 'Saída'
  return (
    <article aria-label={`Rota ${title}`} className="rounded-card border-2 border-ink bg-stone-50 p-3 shadow-e1">
      <header className="px-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xl font-bold tabular"><Route className="size-5" aria-hidden />{title}</h3>
          <Badge tone={r.status === 'dispatched' ? 'sky' : 'amber'}>{COURIER_RUN_STATUS[r.status]}</Badge>
        </div>
        <p className="mt-1 text-sm text-stone-700">{s.total} {s.total === 1 ? 'pedido' : 'pedidos'} · {routeProgressText(s)}</p>
        <p className="text-sm text-stone-500 tabular">{[`montada ${hm(r.created_at)}`, r.dispatched_at && `saiu ${hm(r.dispatched_at)}`].filter(Boolean).join(' · ')}</p>
        {s.next && <p className="mt-2 rounded-control bg-white px-3 py-2 text-sm"><span className="font-semibold">Próxima:</span> parada {s.next.position} · pedido #{s.next.order.number}</p>}
      </header>
      <ol className="mt-3 space-y-3">
        {stops.map((st) => stopActive(st)
          ? <StopCard key={st.delivery_id} id={st.delivery_id} status={st.status} order={st.order} position={st.position} total={stops.length} {...actions} />
          : (
            <li key={st.delivery_id} id={stopDomId(st.delivery_id)} tabIndex={-1} aria-label={`Parada ${st.position}: pedido #${st.order.number}, ${stopOutcome(st)}`}
              className={cn('flex items-center gap-3 rounded-control bg-white px-3 py-2 text-sm outline-none', actions.focus === st.delivery_id && 'ring-4 ring-info-400')}>
              {st.status === 'delivered' ? <CheckCircle2 className="size-5 shrink-0 text-success-700" aria-hidden /> : <AlertTriangle className="size-5 shrink-0 text-warning-700" aria-hidden />}
              <span className="min-w-0 flex-1"><span className="font-semibold tabular">{st.position}. #{st.order.number}</span> · {st.order.customer_name}</span>
              <span className={cn('text-right', st.status === 'delivered' ? 'text-success-700' : 'text-warning-800')}>{stopOutcome(st)}</span>
            </li>
          ))}
      </ol>
    </article>
  )
}

/** Card de uma parada em andamento (da rota ou avulsa): endereço, cobrança, mapas e ações com uma mão. */
function StopCard({ id, status, order: o, position, total, area, focus, onUpdate, onFail }:
  { id: string; status: string; order: RunStop['order']; position?: number; total?: number } & StopActions) {
  const toast = useToast()
  const a = (o.address ?? {}) as Record<string, string>
  const addr = checkStopAddress(a, area)
  const line = stopAddress(a)
  const paid = o.payment_status === 'paid'
  const change = changeToBring({ payment_method: o.payment_method, total: Number(o.total), change_for: o.change_for == null ? null : Number(o.change_for) })
  const tel = telHref(o.customer_phone ?? '')
  const where = position ? `a parada ${position}` : `o pedido #${o.number}`
  async function copy() {
    if (!addr.copyText) return
    if (await copyText(addr.copyText)) toast(`Endereço copiado: ${addr.copyText}`)
    else toast('Não foi possível copiar. Segure o dedo no endereço para copiar.', 'error')
  }
  return (
    <li id={stopDomId(id)} tabIndex={-1} aria-label={`Entrega do pedido #${o.number}`}
      className={cn('rounded-card border border-line bg-white p-4 shadow-e1 outline-none', focus === id && 'ring-4 ring-info-400')}>
      <div className="flex items-center justify-between gap-2"><span className="text-2xl font-bold tabular">#{o.number}</span>
        <span className="flex flex-wrap justify-end gap-1">
          {position != null && <Badge tone="violet">Parada {position} de {total}</Badge>}
          <Badge tone={status === 'picked_up' ? 'sky' : 'amber'}>{status === 'picked_up' ? 'Em rota' : 'Retirar no balcão'}</Badge>
        </span></div>
      <p className="mt-1 text-lg font-semibold">{o.customer_name}</p>
      {line && <p className="mt-1 select-text text-base text-stone-700">{line}</p>}
      {a.reference && <p className="text-sm text-stone-500">Referência: {a.reference}</p>}
      {!addr.ok && <Alert tone="warning" className="mt-2" title={addressProblemText(addr)}>Ligue para o cliente para confirmar. Se não der para entregar, registre "Endereço incorreto".</Alert>}
      {addr.ok && addr.warnings.length > 0 && <p className="mt-1 text-sm text-warning-800">{addr.warnings.join(' · ')}</p>}

      <div className={cn('mt-3 rounded-control p-3 text-sm', paid ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800')}>
        <p className="flex items-center gap-2 font-semibold"><Banknote className="size-4" aria-hidden />
          {paid ? 'Já pago: não cobrar' : <>Cobrar <span className="tabular">{money(o.total)}</span> · {PAYMENT_METHODS[o.payment_method] ?? o.payment_method}</>}</p>
        {!paid && change && <p className="mt-0.5 pl-6">Troco para {money(o.change_for)}: levar <strong className="tabular">{money(change)}</strong></p>}
      </div>
      {o.notes && <p className="mt-2 flex gap-2 rounded-control bg-stone-50 p-2 text-sm"><MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />{o.notes}</p>}

      <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label={`Navegação até ${where}`}>
        {addr.ok ? <>
          <a className={buttonClass('secondary', 'min-h-12 flex-col gap-0.5 px-1 text-xs')} href={googleMapsUrl(addr.query)} target="_blank" rel="noreferrer" aria-label={`Abrir ${where} no Google Maps`}>
            <MapIcon className="size-5" aria-hidden />Google Maps</a>
          <a className={buttonClass('secondary', 'min-h-12 flex-col gap-0.5 px-1 text-xs')} href={wazeUrl(addr.query)} target="_blank" rel="noreferrer" aria-label={`Abrir ${where} no Waze`}>
            <Navigation className="size-5" aria-hidden />Waze</a>
        </> : <>
          <Button variant="secondary" className="min-h-12 flex-col gap-0.5 px-1 text-xs" disabled aria-label={`Google Maps indisponível: ${addressProblemText(addr)}`}><MapIcon className="size-5" aria-hidden />Google Maps</Button>
          <Button variant="secondary" className="min-h-12 flex-col gap-0.5 px-1 text-xs" disabled aria-label={`Waze indisponível: ${addressProblemText(addr)}`}><Navigation className="size-5" aria-hidden />Waze</Button>
        </>}
        <Button variant="secondary" className="min-h-12 flex-col gap-0.5 px-1 text-xs" disabled={!addr.copyText} onClick={copy} aria-label={`Copiar o endereço d${position ? 'a parada ' + position : 'o pedido #' + o.number}`}>
          <Copy className="size-5" aria-hidden />Copiar</Button>
      </div>
      {tel && <a className={buttonClass('secondary', 'mt-2 h-12 w-full')} href={tel} aria-label={`Ligar para ${fmtPhone(o.customer_phone ?? '')}`}>
        <Phone className="size-4" aria-hidden /><span className="tabular">{fmtPhone(o.customer_phone ?? '')}</span></a>}
      <div className="mt-2 grid gap-2">
        {status === 'assigned' && <Button className="h-14 text-base" onClick={() => onUpdate(id, 'picked_up', 'Pedido retirado: boa entrega!')}><PackageCheck className="size-5" aria-hidden />Peguei o pedido</Button>}
        {status === 'picked_up' && <Button className="h-14 text-base" onClick={() => onUpdate(id, 'delivered', 'Entrega concluída')}><PackageCheck className="size-5" aria-hidden />Entregue</Button>}
        <Button variant="ghost" className="h-12 text-danger-700" onClick={() => onFail(id, o.number)}>Não entregue</Button>
      </div>
    </li>
  )
}

/** Saída em montagem: conferir cada pacote pelo código do talão (ou pelo QR, que abre esta tela com o código) e confirmar a saída. */
function RunCheck({ run: r, tenantId, blocked, request, onChanged }:
  { run: Run; tenantId: string; blocked: boolean; request: { code: string; seq: number } | null; onChanged: () => void }) {
  const run = useAction()
  const toast = useToast()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const stops = orderedStops(r.stops)
  const checked = stops.filter((s) => s.checked).length
  const missing = stops.filter((s) => !s.checked)

  async function check(value: string) {
    if (!value.trim() || busy) return
    // erros comuns no balcão respondidos na hora, com o mesmo texto do servidor (que segue validando tudo)
    const n = parseDispatchCode(value)
    if (n === null) { toast('Código inválido: confira os números do talão', 'error'); return }
    const stop = stops.find((s) => s.order.number === n)
    if (!stop) { toast('Este pacote não está na sua saída', 'error'); return }
    if (stop.checked) { toast(`Pacote #${n} já conferido (parada ${stop.position})`); setCode(''); return }
    setBusy(true)
    try {
      const res = await run(() => supabase.rpc('courier_check_code', { p_tenant: tenantId, p_code: value.trim() }))
      if (res !== undefined) {
        const x = res as { number: number; position: number; checked: number; total: number }
        toast(`Pacote #${x.number} conferido (parada ${x.position}) · ${x.checked} de ${x.total}`)
        setCode('')
      }
    } finally { setBusy(false); onChanged() }
  }

  // QR do talão: a tela lê o código do link e pede a conferência aqui
  const lastReq = useRef<number | null>(null)
  useEffect(() => {
    if (!request || lastReq.current === request.seq) return
    lastReq.current = request.seq
    void check(request.code)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])

  async function dispatch() {
    if (busy) return
    setBusy(true)
    try { await run(() => supabase.rpc('dispatch_delivery_run', { p_run: r.id }), `Saída confirmada: ${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'}. Boa rota!`) }
    finally { setBusy(false); onChanged() }
  }

  function submit(e: FormEvent) { e.preventDefault(); void check(code) }

  return (
    <section aria-label="Saída para conferir" className="mb-6 rounded-card border-2 border-ink bg-white p-4 shadow-e1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Route className="size-5" aria-hidden />Saída para conferir</h2>
        <Badge tone={checked === stops.length ? 'green' : 'amber'}>{checked} de {stops.length} conferidos</Badge>
      </div>
      {r.code && <p className="mt-1 text-base font-semibold tabular">{r.code} · {stops.length} {stops.length === 1 ? 'pedido' : 'pedidos'} · montada {hm(r.created_at)}</p>}
      <p className="mt-1 text-sm text-stone-600">Pegue os pacotes no balcão e confira cada um: aponte a câmera do celular para o QR do talão ou digite o código.</p>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <Input aria-label="Código do talão" placeholder="Ex.: 1234-4" inputMode="numeric" autoComplete="off" enterKeyHint="done" className="min-h-12 flex-1 text-lg tabular"
          value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" className="h-12" loading={busy && !!code} disabled={!code.trim()}><ScanLine className="size-5" aria-hidden />Conferir</Button>
      </form>
      <ol className="mt-3 divide-y divide-line">
        {stops.map((s) => (
          <li key={s.delivery_id} aria-label={`Parada ${s.position}: pedido #${s.order.number}${s.checked ? ', conferido' : ''}`} className="flex items-center gap-3 py-2">
            {s.checked ? <CheckCircle2 className="size-6 shrink-0 text-success-700" aria-hidden /> : <Circle className="size-6 shrink-0 text-stone-300" aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="font-semibold tabular">{s.position}. #{s.order.number}</span> · {s.order.customer_name}
              <span className="block truncate text-sm text-stone-500">{stopAddress(s.order.address)}</span>
            </span>
            <span className={cn('text-sm tabular', s.checked ? 'text-success-700' : 'text-stone-500')}>{s.checked ? 'Conferido' : 'A conferir'}</span>
          </li>
        ))}
      </ol>
      {blocked && <p className="mt-3 rounded-control bg-warning-50 p-2 text-sm text-warning-800">Conclua a saída em andamento antes de sair de novo.</p>}
      <Button className="mt-3 h-12 w-full text-base" disabled={!!missing.length || blocked || busy} onClick={dispatch}>
        <PackageCheck className="size-5" aria-hidden />{missing.length ? `Faltam ${missing.length} para conferir` : `Confirmar saída · ${stops.length} ${stops.length === 1 ? 'pacote' : 'pacotes'}`}
      </Button>
      <p className="mt-2 text-xs text-stone-500">A ordem das paradas é a definida pela loja.</p>
    </section>
  )
}
