import { Tag } from 'lucide-react'
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { date, money } from '@/lib/format'
import { Badge, Button, Checkbox, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Coupon { id: string; code: string; description: string | null; discount_type: string; discount_value: number; min_order_value: number
  max_uses: number | null; used_count: number; expires_at: string | null; is_active: boolean }

export default function Coupons() {
  return <FeatureGate feature="coupons" permission="coupons.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const list = useData<Coupon[]>(() => supabase.from('coupons').select('*').eq('tenant_id', tid).order('created_at', { ascending: false }), [tid])
  const [edit, setEdit] = useState<Partial<Coupon> | null>(null)
  async function save() {
    if (!edit) return
    const payload = { tenant_id: tid, code: (edit.code ?? '').toUpperCase().trim(), description: edit.description ?? null, discount_type: edit.discount_type ?? 'percent',
      discount_value: Number(edit.discount_value ?? 0), min_order_value: Number(edit.min_order_value ?? 0), max_uses: edit.max_uses || null,
      expires_at: edit.expires_at || null, is_active: edit.is_active ?? true }
    const r = await run(() => edit.id ? supabase.from('coupons').update(payload).eq('id', edit.id).select() : supabase.from('coupons').insert(payload).select(), 'Cupom salvo')
    if (r) { setEdit(null); list.reload() }
  }
  const label = (c: Coupon) => c.discount_type === 'percent' ? `${c.discount_value}%` : c.discount_type === 'fixed' ? money(c.discount_value) : 'Entrega grátis'
  return (
    <div>
      <PageHeader title="Cupons" actions={t.can('coupons.manage') && <Button onClick={() => setEdit({ discount_type: 'percent', is_active: true })}>Novo cupom</Button>} />
      {list.error && !list.data ? <LoadError message={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <SkeletonList label="Carregando cupons…" /> : !list.data?.length ? <Empty icon={Tag} title="Nenhum cupom"
        action={t.can('coupons.manage') && <Button variant="secondary" onClick={() => setEdit({ discount_type: 'percent', is_active: true })}>Criar o primeiro cupom</Button>}>Crie um código que o cliente digita no carrinho para ganhar desconto ou entrega grátis.</Empty> : (
        <Table head={['Código', 'Desconto', 'Pedido mínimo', 'Usos', 'Validade', 'Status', '']}>
          {list.data.map((c) => <tr key={c.id}><td className="px-3 py-2 font-mono font-medium">{c.code}</td><td className="px-3 py-2">{label(c)}</td>
            <td className="tabular px-3 py-2">{money(c.min_order_value)}</td><td className="tabular px-3 py-2">{c.used_count}{c.max_uses ? ` / ${c.max_uses}` : ''}</td>
            <td className="px-3 py-2">{c.expires_at ? date(c.expires_at) : '—'}</td><td className="px-3 py-2">{c.is_active ? <Badge tone="green">ativo</Badge> : <Badge>inativo</Badge>}</td>
            <td className="px-3 py-2 text-right">{t.can('coupons.manage') && <Button variant="ghost" onClick={() => setEdit(c)}>Editar</Button>}</td></tr>)}
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title="Cupom" footer={<Button onClick={save}>Salvar</Button>}>
          <Field label="Código" hint="Letras maiúsculas e números, sem espaços"><Input value={edit.code ?? ''} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo"><Select value={edit.discount_type} onChange={(e) => setEdit({ ...edit, discount_type: e.target.value })}>
              <option value="percent">Percentual</option><option value="fixed">Valor fixo</option><option value="free_delivery">Entrega grátis</option></Select></Field>
            {edit.discount_type !== 'free_delivery' && <Field label="Valor"><Input type="number" step="0.01" value={edit.discount_value ?? ''} onChange={(e) => setEdit({ ...edit, discount_value: Number(e.target.value) })} /></Field>}
            <Field label="Pedido mínimo (R$)"><Input type="number" step="0.01" value={edit.min_order_value ?? 0} onChange={(e) => setEdit({ ...edit, min_order_value: Number(e.target.value) })} /></Field>
            <Field label="Limite de usos"><Input type="number" min={1} value={edit.max_uses ?? ''} onChange={(e) => setEdit({ ...edit, max_uses: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label="Expira em"><Input type="date" value={edit.expires_at?.slice(0, 10) ?? ''} onChange={(e) => setEdit({ ...edit, expires_at: e.target.value ? new Date(e.target.value + 'T23:59:59').toISOString() : null })} /></Field>
          </div>
          <Checkbox label="Ativo" checked={edit.is_active ?? true} onChange={(v) => setEdit({ ...edit, is_active: v })} />
        </Modal>
      )}
    </div>
  )
}
