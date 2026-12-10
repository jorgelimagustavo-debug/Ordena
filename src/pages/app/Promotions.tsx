import { useState } from 'react'
import { Percent, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { dateTime, money } from '@/lib/format'
import { Badge, Button, Checkbox, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Promo { id: string; name: string; product_id: string | null; category_id: string | null; discount_type: string; discount_value: number
  starts_at: string; ends_at: string | null; is_active: boolean }

export default function Promotions() {
  return <FeatureGate feature="promotions" permission="products.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const list = useData<Promo[]>(() => supabase.from('promotions').select('*').eq('tenant_id', tid).order('starts_at', { ascending: false }), [tid])
  const products = useData<{ id: string; name: string }[]>(() => supabase.from('products').select('id, name').eq('tenant_id', tid).order('name'), [tid])
  const cats = useData<{ id: string; name: string }[]>(() => supabase.from('categories').select('id, name').eq('tenant_id', tid).order('name'), [tid])
  const [edit, setEdit] = useState<Partial<Promo> & { target?: string } | null>(null)
  const now = Date.now()

  async function save() {
    if (!edit) return
    const [kind, id] = (edit.target ?? '').split(':')
    const payload = { tenant_id: tid, name: edit.name, discount_type: edit.discount_type ?? 'percent', discount_value: Number(edit.discount_value),
      product_id: kind === 'p' ? id : null, category_id: kind === 'c' ? id : null, starts_at: edit.starts_at || new Date().toISOString(),
      ends_at: edit.ends_at || null, is_active: edit.is_active ?? true }
    const r = await run(() => edit.id ? supabase.from('promotions').update(payload).eq('id', edit.id).select() : supabase.from('promotions').insert(payload).select(), 'Promoção salva')
    if (r) { setEdit(null); list.reload() }
  }
  return (
    <div>
      <PageHeader title="Promoções" subtitle="Descontos aplicados automaticamente no preço da loja" actions={t.can('promotions.manage') && <Button onClick={() => setEdit({ discount_type: 'percent', is_active: true })}>Nova promoção</Button>} />
      {list.error && !list.data ? <LoadError message={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <SkeletonList label="Carregando promoções…" /> : !list.data?.length ? <Empty icon={Percent} title="Nenhuma promoção"
        action={t.can('promotions.manage') && <Button variant="secondary" onClick={() => setEdit({ discount_type: 'percent', is_active: true })}>Criar a primeira promoção</Button>}>A promoção baixa o preço de produtos na loja automaticamente, sem o cliente digitar código.</Empty> : (
        <Table head={['Promoção', 'Aplica-se a', 'Desconto', 'Período', 'Status', '']}>
          {list.data.map((p) => {
            const live = p.is_active && new Date(p.starts_at).getTime() <= now && (!p.ends_at || new Date(p.ends_at).getTime() > now)
            return <tr key={p.id}><td className="px-3 py-2 font-medium">{p.name}</td>
              <td className="px-3 py-2">{p.product_id ? products.data?.find((x) => x.id === p.product_id)?.name : `Categoria ${cats.data?.find((x) => x.id === p.category_id)?.name ?? ''}`}</td>
              <td className="px-3 py-2">{p.discount_type === 'percent' ? `${p.discount_value}%` : money(p.discount_value)}</td>
              <td className="px-3 py-2 text-xs">{dateTime(p.starts_at)} → {p.ends_at ? dateTime(p.ends_at) : 'sem fim'}</td>
              <td className="px-3 py-2">{live ? <Badge tone="green">vigente</Badge> : <Badge>inativa</Badge>}</td>
              <td className="px-3 py-2 text-right">{t.can('promotions.manage') && <Button variant="ghost" aria-label="Excluir" onClick={async () => { await run(() => supabase.from('promotions').delete().eq('id', p.id), 'Excluída'); list.reload() }}><Trash2 className="size-4" /></Button>}</td></tr>
          })}
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title="Promoção" footer={<Button onClick={save} disabled={!edit.name || !edit.target || !edit.discount_value}>Salvar</Button>}>
          <Field label="Nome"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Aplica-se a"><Select value={edit.target ?? ''} onChange={(e) => setEdit({ ...edit, target: e.target.value })}>
            <option value="">Selecione…</option>
            <optgroup label="Categorias">{cats.data?.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
            <optgroup label="Produtos">{products.data?.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup></Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo"><Select value={edit.discount_type} onChange={(e) => setEdit({ ...edit, discount_type: e.target.value })}><option value="percent">Percentual</option><option value="fixed">Valor fixo</option></Select></Field>
            <Field label="Desconto"><Input type="number" step="0.01" value={edit.discount_value ?? ''} onChange={(e) => setEdit({ ...edit, discount_value: Number(e.target.value) })} /></Field>
            <Field label="Início"><Input type="datetime-local" onChange={(e) => setEdit({ ...edit, starts_at: e.target.value ? new Date(e.target.value).toISOString() : undefined })} /></Field>
            <Field label="Fim (opcional)"><Input type="datetime-local" onChange={(e) => setEdit({ ...edit, ends_at: e.target.value ? new Date(e.target.value).toISOString() : null })} /></Field>
          </div>
          <Checkbox label="Ativa" checked={edit.is_active ?? true} onChange={(v) => setEdit({ ...edit, is_active: v })} />
        </Modal>
      )}
    </div>
  )
}
