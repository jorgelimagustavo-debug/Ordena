import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Printer, RefreshCw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money, ORDER_STATUS } from '@/lib/format'
import { Button, Card, cn, Empty, Input, PageHeader, Spinner, useToast } from '@/components/ui'
import { FeatureGate } from '@/components/gates'
import { preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import { addDays, fulfillmentName, shiftReportHtml, shiftWindow, summarize, todayIn, validTime, type ShiftOrder, type ShiftRange } from '@/lib/shiftReport'

const COLS = 'id, number, status, fulfillment, source, payment_method, payment_status, total, subtotal, discount, delivery_fee, change_for, customer_name, created_at, cancel_reason'
const PAGE = 1000

export default function ShiftSummary() {
  return <FeatureGate feature="order_management" permission="orders.view"><Inner /></FeatureGate>
}

/** Turno salvo só neste aparelho (preferência de tela, sem tocar no banco). */
function useSavedRange(tid: string) {
  const key = `ordena:turno:${tid}`
  const [range, setRange] = useState<ShiftRange>(() => {
    try { const r = JSON.parse(localStorage.getItem(key) ?? ''); if (validTime(r.start) && validTime(r.end)) return r } catch { /* padrão */ }
    return { start: '18:00', end: '02:00' }
  })
  const save = (r: ShiftRange) => { setRange(r); if (validTime(r.start) && validTime(r.end)) try { localStorage.setItem(key, JSON.stringify(r)) } catch { /* sem armazenamento */ } }
  return [range, save] as const
}

function Inner() {
  const t = useTenant()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const base = `/app/${t.tenant.slug}`
  const tzq = useData<{ timezone: string }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const tz = tzq.data?.timezone ?? 'America/Sao_Paulo'
  const today = todayIn(tz)
  const [date, setDate] = useState<string | null>(null)
  const day = date ?? today
  const [mode, setMode] = useState<'day' | 'shift'>('day')
  const [range, setRange] = useSavedRange(tid)
  const rangeOk = validTime(range.start) && validTime(range.end)
  const win = useMemo(() => shiftWindow(day, tz, mode === 'shift' && rangeOk ? range : null), [day, tz, mode, range, rangeOk])
  const print = usePrintSettings(tid)
  const [stamp, setStamp] = useState(() => new Date())

  const q = useData<ShiftOrder[]>(async () => {
    if (tzq.loading) return { data: null, error: null }
    const all: ShiftOrder[] = []
    for (let page = 0; page < 20; page++) {
      const r = await supabase.from('orders').select(COLS).eq('tenant_id', tid).gte('created_at', win.from).lt('created_at', win.to)
        .order('created_at').range(page * PAGE, page * PAGE + PAGE - 1)
      if (r.error) return { data: null, error: r.error }
      all.push(...(r.data as ShiftOrder[]))
      if ((r.data ?? []).length < PAGE) break
    }
    setStamp(new Date())
    return { data: all, error: null }
  }, [tid, win.from, win.to, tzq.loading])
  const s = useMemo(() => (q.data ? summarize(q.data) : null), [q.data])

  // pedidos mudam durante o turno: atualiza sozinho (RLS garante só a própria loja)
  const { reload } = q
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const ch = supabase.channel(`resumo-${tid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${tid}` }, () => {
        clearTimeout(timer); timer = setTimeout(() => reloadRef.current(), 800)
      })
      // a escuta só vale depois do "Subscribed to PostgreSQL": recarrega uma vez nesse momento para não perder
      // mudanças feitas entre a primeira leitura e a assinatura ficar ativa
      .on('system', {}, (p: { extension?: string; status?: string }) => { if (p?.extension === 'postgres_changes' && p.status === 'ok') reloadRef.current() })
      .subscribe()
    return () => { clearTimeout(timer); supabase.removeChannel(ch) }
  }, [tid])

  function printClose() {
    if (!s) return
    const frame = preparePrintFrame()
    const ok = printHtml(shiftReportHtml(s, { storeName: t.tenant.name, paper: print.settings.paper, windowLabel: win.label, timeZone: tz }),
      { kind: 'shift', paper: print.settings.paper, copies: 1 }, frame)
    if (ok) toast('Fechamento enviado para a impressora')
    else toast('A impressão não abriu. Tente de novo.', 'error')
  }

  const pendencias = s ? s.open.length + s.unpaidDone.length : 0
  const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz })

  return (
    <div className="space-y-4">
      <PageHeader title="Resumo do dia" subtitle={<>{win.label} · atualizado às {stamp.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz })}</>}
        actions={<>
          <Button variant="secondary" onClick={() => reload()} aria-label="Atualizar resumo"><RefreshCw className={cn('size-4', q.loading && 'animate-spin')} aria-hidden />Atualizar</Button>
          <Button onClick={printClose} disabled={!s || print.loading}><Printer className="size-4" aria-hidden />Imprimir fechamento</Button>
        </>} />

      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-white p-3">
        <div className="flex gap-1.5">
          <Button variant={day === today ? 'primary' : 'secondary'} className="px-3 py-1.5" aria-pressed={day === today} onClick={() => setDate(today)}>Hoje</Button>
          <Button variant={day === addDays(today, -1) ? 'primary' : 'secondary'} className="px-3 py-1.5" aria-pressed={day === addDays(today, -1)} onClick={() => setDate(addDays(today, -1))}>Ontem</Button>
        </div>
        <label className="text-sm"><span className="block text-xs font-medium text-stone-600">Data</span>
          <Input type="date" value={day} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40 py-1.5" /></label>
        <div className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm" role="group" aria-label="Período">
          {(['day', 'shift'] as const).map((k) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
            className={cn('rounded-md px-3 py-1', mode === k ? 'bg-ink text-white' : '')}>{k === 'day' ? 'Dia inteiro' : 'Turno'}</button>)}
        </div>
        {mode === 'shift' && (
          <div className="flex items-end gap-2">
            <label className="text-sm"><span className="block text-xs font-medium text-stone-600">Início do turno</span>
              <Input type="time" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} className="w-28 py-1.5" /></label>
            <label className="text-sm"><span className="block text-xs font-medium text-stone-600">Fim do turno</span>
              <Input type="time" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} className="w-28 py-1.5" /></label>
            {win.overnight && <span className="pb-2 text-xs text-stone-500">termina no dia seguinte</span>}
          </div>
        )}
      </div>

      {q.error ? <p className="rounded-control bg-danger-50 p-3 text-sm text-danger-800">Não foi possível carregar o resumo: {q.error}</p>
        : !s ? <Spinner /> : s.orders + s.cancelled.count === 0 ? (
          <Empty title="Nenhum pedido neste período">Escolha outra data ou turno. Pedidos cancelados também aparecem aqui quando houver.</Empty>
        ) : <>
          {pendencias > 0 ? (
            <div role="status" className="flex gap-2 rounded-card border border-warning-300 bg-warning-50 p-3 text-sm text-warning-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-700" aria-hidden />
              <div>
                <p className="font-semibold">Antes de fechar, confira:</p>
                {s.open.length > 0 && <p>{s.open.length === 1 ? '1 pedido ainda em andamento' : `${s.open.length} pedidos ainda em andamento`}: {s.open.map((o) => `#${o.number}`).join(', ')}</p>}
                {s.unpaidDone.length > 0 && <p>{s.unpaidDone.length === 1 ? '1 pedido concluído sem pagamento confirmado' : `${s.unpaidDone.length} pedidos concluídos sem pagamento confirmado`}: {s.unpaidDone.map((o) => `#${o.number}`).join(', ')}</p>}
                <Link to={`${base}/pedidos`} className="mt-1 inline-block font-medium underline">Abrir Pedidos</Link>
              </div>
            </div>
          ) : (
            <p role="status" className="flex items-center gap-2 rounded-card border border-success-200 bg-success-50 p-3 text-sm text-success-900">
              <CheckCircle2 className="size-4 text-success-600" aria-hidden />Tudo conferido: nenhum pedido em andamento e nenhum concluído sem pagamento.</p>
          )}

          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Números do período">
            <Kpi label="Vendas" value={money(s.sales)} hint={`${s.orders} ${s.orders === 1 ? 'pedido válido' : 'pedidos válidos'}`} strong />
            <Kpi label="Ticket médio" value={money(s.avgTicket)} hint={s.first && s.last ? `${fmtHour(s.first)} às ${fmtHour(s.last)}` : undefined} />
            <Kpi label="Pago" value={money(s.paid)} hint={`a receber ${money(s.toReceive)}`} />
            <Kpi label="Cancelados" value={String(s.cancelled.count)} hint={money(s.cancelled.total)} tone={s.cancelled.count ? 'red' : undefined} />
          </dl>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Pagamentos e caixa" className="min-w-0 lg:col-span-2">
              <ul className="divide-y divide-stone-100 text-sm sm:hidden" aria-label="Pagamentos por forma (lista)">
                {s.payments.map((p) => (
                  <li key={p.method} className="py-2"><div className="flex justify-between font-medium"><span>{p.label} <span className="font-normal text-stone-500">({p.orders})</span></span>
                    <span className="tabular">{money(p.total)}</span></div>
                    <p className="tabular text-xs"><span className="text-success-700">pago {money(p.paid)}</span> · <span className={p.toReceive > 0 ? 'font-medium text-warning-800' : 'text-stone-500'}>a receber {money(p.toReceive)}</span>
                      {p.refunded > 0 && <span className="text-stone-500"> · estornado {money(p.refunded)}</span>}</p></li>
                ))}
                <li className="flex justify-between py-2 font-semibold"><span>Total</span><span className="tabular">{money(s.sales)}</span></li>
              </ul>
              <div className="hidden overflow-x-auto sm:block"><table className="tabular w-full text-sm" aria-label="Pagamentos por forma">
                <thead className="text-left text-xs text-stone-500"><tr>
                  <th className="pb-1 font-medium">Forma</th><th className="pb-1 text-right font-medium">Pedidos</th><th className="pb-1 text-right font-medium">Total</th>
                  <th className="pb-1 text-right font-medium">Pago</th><th className="pb-1 text-right font-medium">A receber</th>
                  {s.refunded > 0 && <th className="pb-1 text-right font-medium">Estornado</th>}</tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {s.payments.map((p) => (
                    <tr key={p.method}><th scope="row" className="py-1.5 text-left font-medium">{p.label}</th><td className="text-right">{p.orders}</td><td className="text-right">{money(p.total)}</td>
                      <td className="text-right text-success-700">{money(p.paid)}</td><td className={cn('text-right', p.toReceive > 0 && 'font-medium text-warning-800')}>{money(p.toReceive)}</td>
                      {s.refunded > 0 && <td className="text-right">{money(p.refunded)}</td>}</tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-stone-300 font-semibold"><tr>
                  <th scope="row" className="pt-1.5 text-left">Total</th><td className="text-right">{s.orders}</td><td className="text-right">{money(s.sales)}</td>
                  <td className="text-right">{money(s.paid)}</td><td className="text-right">{money(s.toReceive)}</td>{s.refunded > 0 && <td className="text-right">{money(s.refunded)}</td>}</tr></tfoot>
              </table></div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div className="rounded-control bg-stone-50 p-2.5 text-sm"><p className="text-xs text-stone-500">Dinheiro pago (caixa)</p>
                  <p className="tabular text-lg font-semibold">{money(s.cashExpected)}</p><p className="text-xs text-stone-500">Pedidos em dinheiro marcados como pagos</p></div>
                <div className="rounded-control bg-stone-50 p-2.5 text-sm"><p className="text-xs text-stone-500">Troco levado em entregas</p>
                  <p className="tabular text-lg font-semibold">{money(s.changeOut)}</p><p className="text-xs text-stone-500">Sai do fundo de troco e volta com o pagamento</p></div>
              </div>
            </Card>

            <Card title="Por modalidade" className="min-w-0">
              <ul className="space-y-2 text-sm">
                {s.fulfillment.map((f) => (
                  <li key={f.type} className="flex items-baseline justify-between gap-2"><span><span className="font-medium">{fulfillmentName(f.type)}</span>
                    <span className="text-stone-500"> · {f.orders} {f.orders === 1 ? 'pedido' : 'pedidos'}</span>
                    {f.fees > 0 && <span className="block text-xs text-stone-500">taxas de entrega {money(f.fees)}</span>}</span>
                    <span className="tabular font-medium">{money(f.total)}</span></li>
                ))}
              </ul>
              <dl className="tabular mt-3 space-y-0.5 border-t border-line pt-2 text-sm">
                <div className="flex justify-between"><dt>Itens</dt><dd>{money(s.subtotal)}</dd></div>
                {s.discount > 0 && <div className="flex justify-between"><dt>Descontos</dt><dd>- {money(s.discount)}</dd></div>}
                <div className="flex justify-between"><dt>Taxas de entrega</dt><dd>{money(s.deliveryFees)}</dd></div>
                <div className="flex justify-between font-semibold"><dt>Vendas</dt><dd>{money(s.sales)}</dd></div>
              </dl>
            </Card>
          </div>

          {(s.open.length > 0 || s.unpaidDone.length > 0 || s.cancelled.count > 0) && (
            <div className="grid gap-4 lg:grid-cols-2">
              {(s.open.length > 0 || s.unpaidDone.length > 0) && (
                <Card title="Conferir antes de fechar" className="min-w-0">
                  <ul className="divide-y divide-stone-100 text-sm" aria-label="Pedidos para conferir">
                    {s.open.map((o) => <li key={`o${o.number}`} className="flex justify-between gap-2 py-1.5"><span><span className="font-semibold">#{o.number}</span> {o.customer}
                      <span className="block text-xs text-stone-500">{ORDER_STATUS[o.status]?.label ?? o.status}</span></span><span className="tabular">{money(o.total)}</span></li>)}
                    {s.unpaidDone.map((o) => <li key={`u${o.number}`} className="flex justify-between gap-2 py-1.5"><span><span className="font-semibold">#{o.number}</span> {o.customer}
                      <span className="block text-xs text-warning-800">Concluído · {o.method} a receber</span></span><span className="tabular">{money(o.total)}</span></li>)}
                  </ul>
                </Card>
              )}
              {s.cancelled.count > 0 && (
                <Card title="Cancelados" className="min-w-0">
                  <ul className="divide-y divide-stone-100 text-sm" aria-label="Pedidos cancelados">
                    {s.cancelled.list.map((c) => <li key={c.number} className="flex justify-between gap-2 py-1.5"><span><span className="font-semibold">#{c.number}</span> {c.customer}
                      <span className="block text-xs text-stone-500">Motivo: {c.reason}</span></span><span className="tabular text-stone-500 line-through">{money(c.total)}</span></li>)}
                  </ul>
                </Card>
              )}
            </div>
          )}
          <p className="text-xs text-stone-500">Vendas somam os pedidos não cancelados feitos no período, no horário da loja ({tz}). "Pago" e "a receber" seguem o que foi marcado em Pedidos; o Financeiro e os Relatórios continuam com seus próprios filtros.</p>
        </>}
    </div>
  )
}

function Kpi({ label, value, hint, strong, tone }: { label: string; value: string; hint?: string; strong?: boolean; tone?: 'red' }) {
  return (
    <div className={cn('rounded-card border bg-white p-3', strong ? 'border-stone-900' : 'border-line')}>
      <dt className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</dt>
      <dd className={cn('tabular mt-0.5 text-xl font-semibold sm:text-2xl', tone === 'red' ? 'text-danger-700' : 'text-ink')}>{value}</dd>
      {hint && <dd className="text-xs text-stone-500">{hint}</dd>}
    </div>
  )
}
