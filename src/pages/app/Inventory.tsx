import { Boxes } from 'lucide-react'
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime } from '@/lib/format'
import { Badge, Button, Card, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

const REASONS: Record<string, string> = { purchase: 'Entrada (compra)', adjustment: 'Ajuste', loss: 'Perda', sale: 'Venda', return: 'Devolução' }

export default function Inventory() {
  return <FeatureGate feature="inventory_management" permission="inventory.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const prods = useData<{ id: string; name: string; stock_qty: number; track_stock: boolean }[]>(() =>
    supabase.from('products').select('id, name, stock_qty, track_stock').eq('tenant_id', tid).eq('track_stock', true).order('name'), [tid])
  const moves = useData<{ id: number; product_id: string; qty_delta: number; reason: string; note: string | null; created_at: string }[]>(() =>
    supabase.from('stock_movements').select('*').eq('tenant_id', tid).order('created_at', { ascending: false }).limit(50), [tid])
  const [mv, setMv] = useState<{ product_id?: string; qty?: number; reason: string; note?: string } | null>(null)

  async function save() {
    if (!mv?.product_id || !mv.qty) return
    const delta = mv.reason === 'loss' ? -Math.abs(mv.qty) : mv.qty
    const r = await run(() => supabase.from('stock_movements').insert({ tenant_id: tid, product_id: mv.product_id, qty_delta: delta, reason: mv.reason, note: mv.note ?? null }).select(), 'Movimentação registrada')
    if (r) { setMv(null); prods.reload(); moves.reload() }
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Estoque" subtitle="Baixa automática quando o pedido é confirmado; estorno no cancelamento."
        actions={t.can('inventory.manage') && <Button onClick={() => setMv({ reason: 'purchase' })}>Movimentar</Button>} />
      <Card title="Produtos com controle de estoque">
        {prods.error && !prods.data ? <LoadError message={prods.error} onRetry={prods.reload} /> : prods.loading && !prods.data ? <SkeletonList label="Carregando estoque…" /> : !prods.data?.length ? <Empty icon={Boxes} title="Nenhum produto com estoque controlado">Ative “Controlar estoque” no cadastro do produto.</Empty> : (
          <Table head={['Produto', 'Saldo']}>{prods.data.map((p) => <tr key={p.id}><td className="px-3 py-2">{p.name}</td>
            <td className="tabular px-3 py-2">{Number(p.stock_qty)} {Number(p.stock_qty) <= 0 && <Badge tone="red">esgotado</Badge>}</td></tr>)}</Table>
        )}
      </Card>
      <Card title="Últimas movimentações">
        <Table head={['Data', 'Produto', 'Qtd.', 'Motivo', 'Obs.']}>{(moves.data ?? []).map((m) => <tr key={m.id}><td className="px-3 py-2 text-xs">{dateTime(m.created_at)}</td>
          <td className="px-3 py-2">{prods.data?.find((p) => p.id === m.product_id)?.name ?? '—'}</td><td className="tabular px-3 py-2">{m.qty_delta > 0 ? '+' : ''}{Number(m.qty_delta)}</td>
          <td className="px-3 py-2">{REASONS[m.reason]}</td><td className="px-3 py-2 text-xs">{m.note}</td></tr>)}</Table>
      </Card>
      {mv && (
        <Modal open onClose={() => setMv(null)} title="Movimentar estoque" footer={<Button onClick={save}>Registrar</Button>}>
          <Field label="Produto"><Select value={mv.product_id ?? ''} onChange={(e) => setMv({ ...mv, product_id: e.target.value })}>
            <option value="">Selecione…</option>{prods.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
          <Field label="Motivo"><Select value={mv.reason} onChange={(e) => setMv({ ...mv, reason: e.target.value })}>
            <option value="purchase">Entrada (compra)</option><option value="adjustment">Ajuste (+/-)</option><option value="loss">Perda</option></Select></Field>
          <Field label="Quantidade"><Input type="number" step="0.001" value={mv.qty ?? ''} onChange={(e) => setMv({ ...mv, qty: Number(e.target.value) })} /></Field>
          <Field label="Observação"><Input value={mv.note ?? ''} onChange={(e) => setMv({ ...mv, note: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  )
}
