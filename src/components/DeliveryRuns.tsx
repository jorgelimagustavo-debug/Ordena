// Saídas em lote na tela Entregas: a loja escolhe pedidos prontos, monta e ordena a saída de um entregador,
// imprime a folha e, depois que o entregador confere os pacotes e confirma a saída, avisa os clientes pelo wa.me.
// Nada de GPS ou distância: a ordem das paradas é a que a loja definir. Todas as regras ficam no banco (0036).
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, MessageCircle, PackageCheck, Printer, Route, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { money, DELIVERY_STATUS } from '@/lib/format'
import { dateTime } from '@/lib/format'
import { dispatchCode, orderedStops, RUN_STATUS, runNoticeMessage, runSheetHtml, runTotals, stopAddress, type Run, type RunStop } from '@/lib/dispatch'
import { isValidWhatsapp, whatsappUrl } from '@/lib/whatsapp'
import { preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import { Badge, Button, Card, Checkbox, cn, confirmAction, Empty, IconButton, Select, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'

export interface RunCourier { id: string; name: string; is_active: boolean; tenant_user_id: string | null }
export interface ReadyOrder { id: string; number: number; customer_name: string; address: Record<string, string> | null; total: number }

/** Linha de delivery_runs com as paradas embutidas (RLS: quem tem deliveries.view). */
export interface RunRow { id: string; status: Run['status']; courier_id: string; created_at: string; dispatched_at: string | null; closed_at: string | null
  deliveries: { id: string; status: string; run_position: number | null; checked_at: string | null
    orders: RunStop['order'] | RunStop['order'][] | null }[] }

export const RUN_SELECT = 'id, status, courier_id, created_at, dispatched_at, closed_at, deliveries(id, status, run_position, checked_at, ' +
  'orders(id, number, customer_name, customer_phone, address, total, payment_method, payment_status, change_for, notes, status))'

export function toRun(r: RunRow): Run {
  const stops: RunStop[] = (r.deliveries ?? []).flatMap((d) => {
    const o = Array.isArray(d.orders) ? d.orders[0] : d.orders
    return o ? [{ delivery_id: d.id, position: d.run_position ?? 0, status: d.status, checked: !!d.checked_at, code: dispatchCode(o.number), order: o }] : []
  })
  return { id: r.id, status: r.status, created_at: r.created_at, dispatched_at: r.dispatched_at, closed_at: r.closed_at, stops: orderedStops(stops) }
}

export function DeliveryRuns({ runs, ready, couriers, onChanged }: {
  runs: RunRow[]; ready: ReadyOrder[]; couriers: RunCourier[]; onChanged: () => void
}) {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const print = usePrintSettings(t.tenant.tenant_id)
  const tid = t.tenant.tenant_id
  const canManage = t.can('deliveries.manage')
  const [selected, setSelected] = useState<string[]>([])
  const [courier, setCourier] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const withLogin = couriers.filter((c) => c.is_active && c.tenant_user_id)
  const courierName = (id: string) => couriers.find((c) => c.id === id)?.name ?? 'Entregador'
  const list = useMemo(() => runs.map((r) => ({ row: r, run: toRun(r) })), [runs])
  const open = list.filter((x) => x.run.status === 'open')
  const out = list.filter((x) => x.run.status === 'dispatched')
  const sel = selected.filter((id) => ready.some((o) => o.id === id))
  const openOfCourier = open.find((x) => x.row.courier_id === courier)

  async function act<T>(key: string, fn: () => PromiseLike<{ data: T; error: unknown }>, ok?: string) {
    if (busy) return undefined
    setBusy(key)
    try { return await run(fn as never, ok) } finally { setBusy(null); onChanged() }
  }

  async function create() {
    if (!courier || !sel.length) return
    // mantém a ordem da lista (mais antigos primeiro); a loja ajusta depois com as setas
    const ids = ready.filter((o) => sel.includes(o.id)).map((o) => o.id)
    const r = await act('create', () => supabase.rpc('create_delivery_run', { p_tenant: tid, p_courier: courier, p_orders: ids }),
      `Saída montada para ${courierName(courier)}: ${ids.length} ${ids.length === 1 ? 'pedido' : 'pedidos'}`)
    if (r !== undefined) setSelected([])
  }

  async function addTo(runId: string) {
    const ids = ready.filter((o) => sel.includes(o.id)).map((o) => o.id)
    setBusy('add')
    let added = 0
    try {
      for (const id of ids) { const r = await run(() => supabase.rpc('delivery_run_add', { p_run: runId, p_order: id })); if (r !== undefined) added++; else break }
    } finally { setBusy(null); onChanged() }
    if (added) { toast(`${added} ${added === 1 ? 'pedido adicionado' : 'pedidos adicionados'} à saída`); setSelected([]) }
  }

  async function move(r: Run, idx: number, dir: -1 | 1) {
    const ids = r.stops.map((s) => s.order.id)
    const j = idx + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[idx], ids[j]] = [ids[j], ids[idx]]
    await act(`${r.id}:move`, () => supabase.rpc('delivery_run_reorder', { p_run: r.id, p_orders: ids }))
  }

  async function remove(r: Run, s: RunStop) {
    await act(`${r.id}:rm`, () => supabase.rpc('delivery_run_remove', { p_run: r.id, p_order: s.order.id }),
      r.stops.length === 1 ? 'Saída desfeita: o pedido voltou para Prontos para sair' : `Pedido #${s.order.number} voltou para Prontos para sair`)
  }

  async function cancel(r: Run, name: string) {
    const yes = await confirmAction({ title: `Desfazer a saída de ${name}?`, tone: 'danger', confirmLabel: 'Desfazer saída', cancelLabel: 'Voltar',
      message: 'Os pedidos voltam para "Prontos para sair", sem entregador. Nada muda no pedido em si.' })
    if (yes) await act(`${r.id}:cancel`, () => supabase.rpc('cancel_delivery_run', { p_run: r.id }), 'Saída desfeita')
  }

  async function printSheet(r: Run, name: string) {
    // iframe criado no clique; a folha usa a saída como está no servidor agora (não a última lista carregada na tela)
    const frame = preparePrintFrame()
    const fresh = await supabase.from('delivery_runs').select(RUN_SELECT).eq('id', r.id).maybeSingle()
    const html = runSheetHtml(fresh.data ? toRun(fresh.data as unknown as RunRow) : r, { storeName: t.tenant.name, courierName: name, paper: print.settings.paper })
    if (printHtml(html, { kind: 'run', paper: print.settings.paper, copies: 1 }, frame)) toast(`Folha da saída de ${name} enviada para a impressora`)
    else toast('A impressão não abriu. Tente de novo.', 'error')
  }

  return (
    <>
      <Card title="Prontos para sair" actions={<span className="text-xs text-stone-500">Só pedidos de entrega no estado Pronto entram numa saída.</span>}>
        {!ready.length ? (
          <Empty icon={PackageCheck} title="Nenhum pedido pronto para sair">Quando a cozinha marcar um pedido de entrega como Pronto, ele aparece aqui para entrar numa saída.</Empty>
        ) : (
          <div className="space-y-3">
            <ul className="divide-y divide-stone-100" aria-label="Pedidos prontos para sair">
              {ready.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  {canManage
                    ? <Checkbox label={<span className="font-semibold tabular">#{o.number}</span>} checked={sel.includes(o.id)}
                        onChange={(v) => setSelected((s) => (v ? [...s, o.id] : s.filter((x) => x !== o.id)))} />
                    : <span className="font-semibold tabular">#{o.number}</span>}
                  <span className="min-w-40 flex-1">{o.customer_name}<span className="block text-xs text-stone-500">{stopAddress(o.address)}</span></span>
                  <span className="text-xs text-stone-500 tabular">{dispatchCode(o.number)}</span>
                  <span className="tabular w-20 text-right">{money(o.total)}</span>
                </li>
              ))}
            </ul>
            {canManage && (
              withLogin.length ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
                  <Select aria-label="Entregador da saída" className="w-56" value={courier} onChange={(e) => setCourier(e.target.value)}>
                    <option value="">Escolha o entregador…</option>
                    {withLogin.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                  {openOfCourier
                    ? <Button disabled={!sel.length} loading={busy === 'add'} onClick={() => addTo(openOfCourier.run.id)}>
                        <Route className="size-4" aria-hidden />Adicionar à saída de {courierName(courier)} ({sel.length})</Button>
                    : <Button disabled={!courier || !sel.length} loading={busy === 'create'} onClick={create}>
                        <Route className="size-4" aria-hidden />Montar saída{sel.length ? ` com ${sel.length} ${sel.length === 1 ? 'pedido' : 'pedidos'}` : ''}</Button>}
                  <span className="text-xs text-stone-500">Até 20 paradas. A ordem é a sua: ajuste com as setas.</span>
                </div>
              ) : (
                <p className="border-t border-stone-100 pt-3 text-xs text-stone-500">
                  Para montar uma saída, o entregador precisa de login no ORDENA (é ele quem confere os pacotes pelo código do talão). Sem login, atribua um a um em "Pedidos para entrega".
                </p>
              )
            )}
          </div>
        )}
      </Card>

      {(open.length > 0 || out.length > 0) && (
        <Card title="Saídas">
          <div className="grid gap-4 lg:grid-cols-2">
            {[...out, ...open].map(({ row, run: r }) => {
              const name = courierName(row.courier_id)
              const checked = r.stops.filter((s) => s.checked).length
              const totals = runTotals(r.stops)
              return (
                <section key={r.id} aria-label={`Saída de ${name}`} className="rounded-card border border-line bg-white p-4">
                  <header className="flex flex-wrap items-center gap-2">
                    <h3 className="flex-1 font-semibold">{name}</h3>
                    <Badge tone={r.status === 'dispatched' ? 'sky' : 'amber'}>{RUN_STATUS[r.status]}</Badge>
                    {r.status === 'open' && <Badge tone={checked === r.stops.length ? 'green' : 'stone'}>{checked} de {r.stops.length} conferidos</Badge>}
                  </header>
                  <p className="mt-1 text-xs text-stone-500">
                    {r.status === 'dispatched' && r.dispatched_at ? `Saiu ${dateTime(r.dispatched_at)} · ` : ''}
                    A cobrar <span className="tabular">{money(totals.collect)}</span>{totals.change > 0 ? <> · troco a levar <span className="tabular">{money(totals.change)}</span></> : null}
                  </p>
                  <ol className="mt-3 divide-y divide-stone-100">
                    {r.stops.map((s, i) => {
                      const st = DELIVERY_STATUS[s.status]
                      const phone = s.order.customer_phone ?? ''
                      return (
                        <li key={s.delivery_id} aria-label={`Parada ${s.position}: pedido #${s.order.number}`} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                          <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{s.position}</span>
                          <span className="min-w-36 flex-1">
                            <span className="font-semibold tabular">#{s.order.number}</span> · {s.order.customer_name}
                            <span className="block text-xs text-stone-500">{stopAddress(s.order.address)}</span>
                          </span>
                          {r.status === 'open'
                            ? <Badge tone={s.checked ? 'green' : 'stone'}>{s.checked ? 'Conferido' : 'A conferir'}</Badge>
                            : <Badge tone={st?.tone ?? 'stone'}>{st?.label ?? s.status}</Badge>}
                          {r.status === 'open' && canManage && (
                            <span className="flex">
                              <IconButton label={`Subir o pedido #${s.order.number}`} icon={ArrowUp} disabled={i === 0 || !!busy} onClick={() => move(r, i, -1)} />
                              <IconButton label={`Descer o pedido #${s.order.number}`} icon={ArrowDown} disabled={i === r.stops.length - 1 || !!busy} onClick={() => move(r, i, 1)} />
                              <IconButton label={`Tirar o pedido #${s.order.number} da saída`} icon={X} disabled={!!busy} onClick={() => remove(r, s)} />
                            </span>
                          )}
                          {r.status === 'dispatched' && s.status === 'picked_up' && isValidWhatsapp(phone) && (
                            <a className={cn('inline-flex min-h-9 items-center gap-1 rounded-control border border-line px-2.5 text-xs font-medium hover:bg-stone-50')}
                              href={whatsappUrl(phone, runNoticeMessage(s.order.customer_name, s.order.number, s.position, r.stops.length, t.tenant.name))}
                              target="_blank" rel="noreferrer" aria-label={`Avisar o cliente do pedido #${s.order.number} pelo WhatsApp`}>
                              <MessageCircle className="size-4" aria-hidden />Avisar
                            </a>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                  <footer className="mt-3 flex flex-wrap gap-2 border-t border-stone-100 pt-3">
                    <Button variant="secondary" onClick={() => printSheet(r, name)}><Printer className="size-4" aria-hidden />Imprimir folha da saída</Button>
                    {r.status === 'open' && canManage && <Button variant="ghost" className="text-danger-700" loading={busy === `${r.id}:cancel`} onClick={() => cancel(r, name)}>Desfazer saída</Button>}
                  </footer>
                  <p className="mt-2 text-xs text-stone-500">
                    {r.status === 'open'
                      ? 'O entregador confere cada pacote pelo código do talão (ou QR) e confirma a saída no celular.'
                      : 'Depois da saída, avise cada cliente pelo WhatsApp. O entregador marca Entregue ou Não entregue em cada parada.'}
                  </p>
                </section>
              )
            })}
          </div>
        </Card>
      )}
    </>
  )
}
