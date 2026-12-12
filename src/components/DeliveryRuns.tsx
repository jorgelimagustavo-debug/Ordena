// Saídas em lote ("LOTE-0001"): leitura comum à Central de Despacho e à tela Entregas.
// A montagem, a conferência, o despacho e a resolução de pendências ficam na Central de Despacho
// (src/pages/app/Dispatch.tsx). Todas as regras ficam no banco (0036 + 0037). Sem GPS nem distância.
import { dispatchCode, orderedStops, type Occurrence, type Run, type RunStop } from '@/lib/dispatch'

export interface RunCourier { id: string; name: string; is_active: boolean; tenant_user_id: string | null }

/** Linha de delivery_runs com as paradas embutidas (RLS: quem tem deliveries.view). */
export interface RunRow { id: string; status: Run['status']; courier_id: string; created_at: string; dispatched_at: string | null; closed_at: string | null
  code?: string | null; seq?: number | null; created_by?: string | null; dispatched_by?: string | null; dispatch_channel?: 'store' | 'courier' | null
  deliveries: { id: string; status: string; courier_id?: string | null; run_position: number | null; checked_at: string | null
    occurrence?: Occurrence | null; occurrence_at?: string | null
    orders: RunStop['order'] | RunStop['order'][] | null }[] }

export const RUN_SELECT = 'id, code, seq, status, courier_id, created_at, created_by, dispatched_at, dispatched_by, dispatch_channel, closed_at, ' +
  'deliveries(id, status, courier_id, run_position, checked_at, occurrence, occurrence_at, ' +
  'orders(id, number, customer_name, customer_phone, address, total, payment_method, payment_status, change_for, notes, status))'

export function toRun(r: RunRow): Run {
  const stops: RunStop[] = (r.deliveries ?? []).flatMap((d) => {
    const o = Array.isArray(d.orders) ? d.orders[0] : d.orders
    return o ? [{ delivery_id: d.id, position: d.run_position ?? 0, status: d.status, checked: !!d.checked_at, code: dispatchCode(o.number), order: o,
      occurrence: d.occurrence ?? null, occurrence_at: d.occurrence_at ?? null }] : []
  })
  return { id: r.id, status: r.status, created_at: r.created_at, dispatched_at: r.dispatched_at, closed_at: r.closed_at, stops: orderedStops(stops),
    code: r.code ?? null, courier_id: r.courier_id, created_by: r.created_by ?? null, dispatched_by: r.dispatched_by ?? null,
    dispatch_channel: r.dispatch_channel ?? null }
}
