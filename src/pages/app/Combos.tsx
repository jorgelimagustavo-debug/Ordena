import { useState } from 'react'
import { Gift, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { canMarkSoldOut, SoldOutToggle } from '@/components/SoldOutToggle'
import { money } from '@/lib/format'
import { Badge, Button, Checkbox, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table, Textarea } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Combo { id: string; name: string; description: string | null; price: number; is_active: boolean; sold_out_until?: string | null; combo_items: { product_id: string; quantity: number }[] }

export default function Combos() {
  return <FeatureGate feature="combos" permission="products.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const combos = useData<Combo[]>(() => supabase.from('combos').select('*, combo_items(product_id, quantity)').eq('tenant_id', tid).order('name'), [tid])
  const products = useData<{ id: string; name: string; price: number }[]>(() => supabase.from('products').select('id, name, price').eq('tenant_id', tid).order('name'), [tid])
  const [edit, setEdit] = useState<Partial<Combo> | null>(null)
  const [items, setItems] = useState<{ product_id: string; quantity: number }[]>([])

  async function save() {
    if (!edit?.name) return
    const payload = { tenant_id: tid, name: edit.name, description: edit.description ?? null, price: Number(edit.price ?? 0), is_active: edit.is_active ?? true }
    const saved = await run(() => edit.id ? supabase.from('combos').update(payload).eq('id', edit.id).select() : supabase.from('combos').insert(payload).select())
    const id = (saved as Combo[] | undefined)?.[0]?.id
    if (!id) return
    await supabase.from('combo_items').delete().eq('combo_id', id)
    if (items.length) await run(() => supabase.from('combo_items').insert(items.map((i) => ({ ...i, tenant_id: tid, combo_id: id }))), 'Combo salvo')
    setEdit(null); combos.reload()
  }
  const sumItems = items.reduce((s, i) => s + (products.data?.find((p) => p.id === i.product_id)?.price ?? 0) * i.quantity, 0)

  return (
    <div>
      <PageHeader title="Combos" actions={t.can('combos.manage') && <Button onClick={() => { setEdit({ is_active: true }); setItems([]) }}>Novo combo</Button>} />
      {combos.error && !combos.data ? <LoadError message={combos.error} onRetry={combos.reload} /> : combos.loading && !combos.data ? <SkeletonList label="Carregando combos…" /> : !combos.data?.length ? <Empty icon={Gift} title="Nenhum combo cadastrado"
        action={t.can('combos.manage') && <Button variant="secondary" onClick={() => { setEdit({ is_active: true }); setItems([]) }}>Criar o primeiro combo</Button>}>Junte produtos do cardápio num preço especial (ex.: pizza + refrigerante). O combo aparece na loja como um item.</Empty> : (
        <Table head={['Combo', 'Itens', 'Preço', 'Status', '']}>
          {combos.data.map((c) => (
            <tr key={c.id}><td className="px-3 py-2 font-medium">{c.name}</td>
              <td className="px-3 py-2 text-xs">{c.combo_items.map((i) => `${i.quantity}x ${products.data?.find((p) => p.id === i.product_id)?.name ?? ''}`).join(' + ')}</td>
              <td className="tabular px-3 py-2">{money(c.price)}</td><td className="px-3 py-2"><span className="flex flex-wrap items-center gap-2">{c.is_active ? <Badge tone="green">ativo</Badge> : <Badge>inativo</Badge>}
                {c.is_active && canMarkSoldOut(t) && <SoldOutToggle kind="combo" id={c.id} name={c.name} until={c.sold_out_until} onDone={combos.reload} />}</span></td>
              <td className="px-3 py-2 text-right">{t.can('combos.manage') && <>
                <Button variant="ghost" onClick={() => { setEdit(c); setItems(c.combo_items) }}>Editar</Button>
                <Button variant="ghost" aria-label="Excluir" onClick={async () => { if (await confirmAction({ title: 'Excluir combo?', message: 'O combo sai da loja. Pedidos antigos continuam com o histórico.', confirmLabel: 'Excluir', tone: 'danger' })) { await run(() => supabase.from('combos').delete().eq('id', c.id), 'Excluído'); combos.reload() } }}><Trash2 className="size-4" /></Button></>}</td></tr>
          ))}
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title="Combo" footer={<Button onClick={save} disabled={!items.length}>Salvar</Button>}>
          <Field label="Nome"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Descrição"><Textarea value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <Select value="" onChange={(e) => e.target.value && setItems([...items, { product_id: e.target.value, quantity: 1 }])}>
            <option value="">Adicionar produto ao combo…</option>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <ul className="space-y-1 text-sm">{items.map((i, k) => (
            <li key={k} className="flex items-center gap-2"><span className="flex-1">{products.data?.find((p) => p.id === i.product_id)?.name}</span>
              <Input type="number" min={1} className="w-20" value={i.quantity} onChange={(e) => setItems(items.map((x, j) => j === k ? { ...x, quantity: Number(e.target.value) } : x))} />
              <Button variant="ghost" aria-label="Remover" onClick={() => setItems(items.filter((_, j) => j !== k))}><Trash2 className="size-4" /></Button></li>))}</ul>
          <Field label="Preço do combo (R$)" hint={`Soma dos itens: ${money(sumItems)}`}><Input type="number" step="0.01" value={edit.price ?? ''} onChange={(e) => setEdit({ ...edit, price: Number(e.target.value) })} /></Field>
          <Checkbox label="Ativo" checked={edit.is_active ?? true} onChange={(v) => setEdit({ ...edit, is_active: v })} />
        </Modal>
      )}
    </div>
  )
}
