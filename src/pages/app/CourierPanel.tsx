import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Banknote, Bike, CheckCircle2, Circle, MapPin, MessageSquareWarning, PackageCheck, Phone, Route, ScanLine } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, DELIVERY_STATUS, money, PAYMENT_METHODS } from '@/lib/format'
import { fmtPhone, telHref } from '@/lib/ticket'
import { addressLine, changeToBring } from '@/lib/orderQueue'
import { Badge, Button, buttonClass, cn, confirmAction, Empty, Input, PageHeader, SkeletonList, useToast } from '@/components/ui'
import { CHECK_PARAM, orderedStops, parseDispatchCode, stopAddress, type Run } from '@/lib/dispatch'
import { FeatureGate, useAction } from '@/components/gates'

interface MyDelivery { id: string; status: string; fee: number; assigned_at: string; delivered_at: string | null
  order: { number: number; customer_name: string; customer_phone: string; address: Record<string, string> | null; total: number
    payment_method: string; payment_status: string; change_for: number | null; notes: string | null; status: string } }

export default function CourierPanel() {
  return <FeatureGate feature="delivery_management" permission="deliveries.update_own"><CourierInner /></FeatureGate>
}

function CourierInner() {
  const t = useTenant()
  const run = useAction()
  const { data, loading, error, reload } = useData<MyDelivery[]>(() => supabase.rpc('courier_my_deliveries', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  // saídas em lote do próprio entregador (em montagem e na rua)
  const runs = useData<Run[]>(() => supabase.rpc('courier_my_runs', { p_tenant: t.tenant.tenant_id }), [t.tenant.tenant_id])
  const reloadRuns = runs.reload
  useEffect(() => {
    // RLS: o entregador só recebe eventos das próprias entregas e saídas
    const ch = supabase.channel(`courier-${t.tenant.tenant_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => { reload(); reloadRuns() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_runs', filter: `tenant_id=eq.${t.tenant.tenant_id}` }, () => { reload(); reloadRuns() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [t.tenant.tenant_id, reload, reloadRuns])

  const update = async (id: string, status: string, msg: string) => { await run(() => supabase.rpc('courier_update_delivery', { p_delivery: id, p_status: status }), msg); reload() }
  async function notDelivered(d: MyDelivery) {
    // o servidor marca a entrega como não entregue e não mexe no pedido: a loja decide o que fazer
    const yes = await confirmAction({ title: `Registrar o pedido #${d.order.number} como não entregue?`, tone: 'danger',
      message: 'A entrega sai da sua lista e aparece como "Não entregue" para a loja decidir o que fazer. Não dá para desfazer por aqui.',
      confirmLabel: 'Registrar não entregue', cancelLabel: 'Voltar' })
    if (yes) await update(d.id, 'failed', 'Registrado como não entregue')
  }
  const building = (runs.data ?? []).find((r) => r.status === 'open')
  const onRoute = (runs.data ?? []).find((r) => r.status === 'dispatched')
  // paradas da saída em montagem ficam no quadro de conferência; as da saída na rua seguem a ordem da loja
  const inBuilding = new Set(building?.stops.map((s) => s.delivery_id) ?? [])
  const routePos = new Map(onRoute?.stops.map((s) => [s.delivery_id, s.position]) ?? [])
  const open = (data ?? []).filter((d) => ['assigned', 'picked_up'].includes(d.status) && !inBuilding.has(d.id))
    .sort((a, b) => (routePos.get(a.id) ?? 999) - (routePos.get(b.id) ?? 999))
  const done = (data ?? []).filter((d) => !['assigned', 'picked_up'].includes(d.status))

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Minhas entregas" subtitle={open.length ? `${open.length} em andamento` : undefined} />
      {building && <RunCheck run={building} tenantId={t.tenant.tenant_id} blocked={!!onRoute} onChanged={() => { reload(); reloadRuns() }} />}
      {loading && !data ? <SkeletonList rows={2} label="Carregando suas entregas…" />
        : error && !data ? <Empty title="Não foi possível carregar suas entregas" action={<Button variant="secondary" onClick={reload}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
        : !open.length ? (building ? null : <Empty icon={Bike} title="Nenhuma entrega atribuída a você">Quando a loja passar uma entrega para você, ela aparece aqui na hora.</Empty>)
        : (
          <ul className="space-y-4">
            {open.map((d) => {
              const a = d.order.address ?? {}
              const addr = addressLine(a)
              const paid = d.order.payment_status === 'paid'
              const change = changeToBring(d.order)
              const tel = telHref(d.order.customer_phone)
              return (
                <li key={d.id} aria-label={`Entrega do pedido #${d.order.number}`} className="rounded-card border border-line bg-white p-4 shadow-e1">
                  <div className="flex items-center justify-between gap-2"><span className="text-2xl font-bold tabular">#{d.order.number}</span>
                    <span className="flex flex-wrap justify-end gap-1">
                      {routePos.has(d.id) && <Badge tone="violet">Parada {routePos.get(d.id)} de {onRoute?.stops.length}</Badge>}
                      <Badge tone={d.status === 'picked_up' ? 'sky' : 'amber'}>{d.status === 'picked_up' ? 'Em rota' : 'Retirar no balcão'}</Badge>
                    </span></div>
                  <p className="mt-1 text-lg font-semibold">{d.order.customer_name}</p>
                  {addr && <p className="mt-1 text-base text-stone-700">{addr}</p>}
                  {a.reference && <p className="text-sm text-stone-500">Referência: {a.reference}</p>}

                  <div className={cn('mt-3 rounded-control p-3 text-sm', paid ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800')}>
                    <p className="flex items-center gap-2 font-semibold"><Banknote className="size-4" aria-hidden />
                      {paid ? 'Já pago: não cobrar' : <>Cobrar <span className="tabular">{money(d.order.total)}</span> · {PAYMENT_METHODS[d.order.payment_method] ?? d.order.payment_method}</>}</p>
                    {!paid && change && <p className="mt-0.5 pl-6">Troco para {money(d.order.change_for)}: levar <strong className="tabular">{money(change)}</strong></p>}
                  </div>
                  {d.order.notes && <p className="mt-2 flex gap-2 rounded-control bg-stone-50 p-2 text-sm"><MessageSquareWarning className="mt-0.5 size-4 shrink-0" aria-hidden />{d.order.notes}</p>}

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {addr && <a className={buttonClass('secondary', 'min-h-12')} href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer">
                      <MapPin className="size-4" aria-hidden />Abrir no mapa</a>}
                    {tel && <a className={buttonClass('secondary', 'min-h-12')} href={tel} aria-label={`Ligar para ${fmtPhone(d.order.customer_phone)}`}>
                      <Phone className="size-4" aria-hidden /><span className="tabular">{fmtPhone(d.order.customer_phone)}</span></a>}
                  </div>
                  <div className="mt-2 grid gap-2">
                    {d.status === 'assigned' && <Button className="min-h-12 text-base" onClick={() => update(d.id, 'picked_up', 'Pedido retirado: boa entrega!')}><PackageCheck className="size-5" aria-hidden />Peguei o pedido</Button>}
                    {d.status === 'picked_up' && <Button className="min-h-12 text-base" onClick={() => update(d.id, 'delivered', 'Entrega concluída')}><PackageCheck className="size-5" aria-hidden />Entregue</Button>}
                    <Button variant="ghost" className="min-h-11 text-danger-700" onClick={() => notDelivered(d)}>Não entregue</Button>
                  </div>
                </li>
              )
            })}
          </ul>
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
    </div>
  )
}

/** Saída em montagem: conferir cada pacote pelo código do talão (ou pelo QR, que abre esta tela com o código) e confirmar a saída. */
function RunCheck({ run: r, tenantId, blocked, onChanged }: { run: Run; tenantId: string; blocked: boolean; onChanged: () => void }) {
  const run = useAction()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const done = useRef<string | null>(null)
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

  // QR do talão: /minhas-entregas?conferir=1234-4 confere na hora e limpa o endereço
  const fromQr = params.get(CHECK_PARAM)
  useEffect(() => {
    if (!fromQr || done.current === fromQr) return
    done.current = fromQr
    const next = new URLSearchParams(params); next.delete(CHECK_PARAM); setParams(next, { replace: true })
    void check(fromQr)
  }, [fromQr])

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
      <p className="mt-1 text-sm text-stone-600">Pegue os pacotes no balcão e confira cada um: aponte a câmera do celular para o QR do talão ou digite o código.</p>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <Input aria-label="Código do talão" placeholder="Ex.: 1234-4" inputMode="numeric" autoComplete="off" enterKeyHint="done" className="min-h-12 flex-1 text-lg tabular"
          value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" className="min-h-12" loading={busy && !!code} disabled={!code.trim()}><ScanLine className="size-5" aria-hidden />Conferir</Button>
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
      <Button className="mt-3 min-h-12 w-full text-base" disabled={!!missing.length || blocked || busy} onClick={dispatch}>
        <PackageCheck className="size-5" aria-hidden />{missing.length ? `Faltam ${missing.length} para conferir` : `Confirmar saída · ${stops.length} ${stops.length === 1 ? 'pacote' : 'pacotes'}`}
      </Button>
      <p className="mt-2 text-xs text-stone-500">A ordem das paradas é a definida pela loja.</p>
    </section>
  )
}
