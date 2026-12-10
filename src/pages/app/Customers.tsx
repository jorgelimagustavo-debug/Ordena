import { Users } from 'lucide-react'
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { date, dateTime, money, ORDER_STATUS } from '@/lib/format'
import { Badge, Button, Checkbox, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table, Textarea } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Customer { id: string; name: string; phone: string; email: string | null; notes: string | null; tags: string[]; marketing_consent: boolean
  orders_count: number; total_spent: number; last_order_at: string | null }
interface Detail extends Customer { avg_ticket: number; days_between_orders: number | null; addresses: Record<string, string>[]
  orders: { id: string; number: number; total: number; status: string; created_at: string }[]; favorite_products: { name: string; qty: number }[]
  interactions: { id: string; type: string; content: string; created_at: string }[] | null }

export default function Customers() {
  return <FeatureGate feature="customer_management" permission="customers.view"><Inner /></FeatureGate>
}

export function CustomerDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTenant()
  const run = useAction()
  const { data, reload } = useData<Detail>(() => supabase.rpc('customer_detail', { p_customer: id }), [id])
  const [note, setNote] = useState('')
  const [type, setType] = useState('note')
  if (!data) return null
  return (
    <Modal open wide onClose={onClose} title={data.name}>
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <div><p className="text-xs text-stone-500">Pedidos</p><p className="tabular font-semibold">{data.orders_count}</p></div>
        <div><p className="text-xs text-stone-500">Total gasto</p><p className="tabular font-semibold">{money(data.total_spent)}</p></div>
        <div><p className="text-xs text-stone-500">Ticket médio</p><p className="tabular font-semibold">{money(data.avg_ticket)}</p></div>
        <div><p className="text-xs text-stone-500">Frequência</p><p className="font-semibold">{data.days_between_orders ? `a cada ${data.days_between_orders} dias` : '—'}</p></div>
      </div>
      <p className="text-sm">+{data.phone} {data.email && `· ${data.email}`} {data.marketing_consent ? <Badge tone="green">aceita contato</Badge> : <Badge>sem consentimento de marketing</Badge>}</p>
      {data.favorite_products.length > 0 && <p className="text-sm">Preferidos: {data.favorite_products.map((f) => `${f.name} (${f.qty})`).join(', ')}</p>}
      {data.addresses.length > 0 && <div className="text-sm"><p className="font-medium">Endereços</p>{data.addresses.map((a, i) => <p key={i} className="text-stone-600">{[a.street, a.number, a.neighborhood].filter(Boolean).join(', ')}</p>)}</div>}
      <div><p className="text-sm font-medium">Histórico de compras</p>
        <ul className="mt-1 max-h-48 divide-y divide-stone-100 overflow-y-auto text-sm">{data.orders.map((o) => (
          <li key={o.id} className="flex justify-between py-1.5"><span>#{o.number} · {dateTime(o.created_at)}</span><span className="flex gap-2"><Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge><span className="tabular">{money(o.total)}</span></span></li>))}</ul></div>
      {data.interactions !== null && (
        <div><p className="text-sm font-medium">Relacionamento (CRM)</p>
          <ul className="mt-1 space-y-1 text-sm">{data.interactions.map((i) => <li key={i.id} className="rounded bg-stone-50 p-2"><Badge>{i.type}</Badge> {i.content} <span className="text-xs text-stone-500">{dateTime(i.created_at)}</span></li>)}</ul>
          {t.can('crm.edit') && (
            <div className="mt-2 flex gap-2"><Select className="w-36" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="note">Anotação</option><option value="call">Ligação</option><option value="whatsapp">WhatsApp</option><option value="complaint">Reclamação</option><option value="feedback">Elogio</option><option value="campaign">Campanha</option></Select>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Registrar interação" />
              <Button disabled={!note.trim()} onClick={async () => { const { data: u } = await supabase.auth.getUser()
                await run(() => supabase.from('customer_interactions').insert({ tenant_id: t.tenant.tenant_id, customer_id: id, type, content: note, created_by: u.user?.id }).select(), 'Registrado'); setNote(''); reload() }}>Salvar</Button></div>
          )}
        </div>
      )}
    </Modal>
  )
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const [q, setQ] = useState('')
  const list = useData<Customer[]>(() => {
    let b = supabase.from('customers').select('*').eq('tenant_id', tid).order('last_order_at', { ascending: false, nullsFirst: false }).limit(300)
    if (q.trim()) b = b.or(`name.ilike.%${q.replace(/[%,()]/g, '')}%,phone.ilike.%${q.replace(/\D/g, '')}%`)
    return b
  }, [tid, q])
  const [edit, setEdit] = useState<Partial<Customer> | null>(null)
  const [detail, setDetail] = useState<string | null>(null)

  async function save() {
    if (!edit) return
    const payload = { tenant_id: tid, name: edit.name, phone: (edit.phone ?? '').replace(/\D/g, '').replace(/^(?=\d{10,11}$)/, '55'), email: edit.email || null,
      notes: edit.notes || null, tags: edit.tags ?? [], marketing_consent: edit.marketing_consent ?? false }
    const r = await run(() => edit.id ? supabase.from('customers').update(payload).eq('id', edit.id).select() : supabase.from('customers').insert(payload).select(), 'Cliente salvo')
    if (r) { setEdit(null); list.reload() }
  }
  return (
    <div>
      <PageHeader title="Clientes" actions={<>
        <Input aria-label="Buscar cliente" placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />
        {t.can('customers.create') && <Button onClick={() => setEdit({})}>Novo cliente</Button>}</>} />
      {list.error && !list.data ? <LoadError message={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <SkeletonList label="Carregando clientes…" /> : !list.data?.length ? <Empty icon={Users} title="Nenhum cliente ainda">Clientes são criados automaticamente a cada pedido.</Empty> : (
        <Table head={['Nome', 'Telefone', 'Pedidos', 'Total', 'Último pedido', '']}>
          {list.data.map((c) => <tr key={c.id}><td className="px-3 py-2"><button className="font-medium underline-offset-2 hover:underline" onClick={() => setDetail(c.id)}>{c.name}</button>
            {c.tags.map((tg) => <Badge key={tg}>{tg}</Badge>)}</td><td className="px-3 py-2">+{c.phone}</td><td className="tabular px-3 py-2">{c.orders_count}</td>
            <td className="tabular px-3 py-2">{money(c.total_spent)}</td><td className="px-3 py-2">{date(c.last_order_at)}</td>
            <td className="px-3 py-2 text-right">{t.can('customers.edit') && <Button variant="ghost" onClick={() => setEdit(c)}>Editar</Button>}
              {t.can('customers.delete') && <Button variant="ghost" onClick={async () => { if (await confirmAction({ title: `Excluir os dados de ${c.name}?`, message: 'Direito de exclusão (LGPD).\n\nO cadastro, endereços e histórico de contato serão apagados. Nos pedidos, nome, telefone, endereço e observações serão anonimizados; valores e itens ficam para a contabilidade. Não é possível desfazer.', confirmLabel: 'Excluir dados', tone: 'danger' })) { await run(() => supabase.rpc('erase_customer', { p_customer: c.id }), 'Dados do cliente excluídos'); list.reload() } }}>Excluir</Button>}</td></tr>)}
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title="Cliente" footer={<Button onClick={save}>Salvar</Button>}>
          <Field label="Nome"><Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Telefone (com DDD)"><Input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
          <Field label="E-mail"><Input type="email" value={edit.email ?? ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
          <Field label="Etiquetas" hint="Separadas por vírgula"><Input value={(edit.tags ?? []).join(', ')} onChange={(e) => setEdit({ ...edit, tags: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
          <Field label="Observações"><Textarea value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          <Checkbox label="Cliente autorizou contato de marketing (LGPD)" checked={edit.marketing_consent ?? false} onChange={(v) => setEdit({ ...edit, marketing_consent: v })} />
        </Modal>
      )}
      {detail && <CustomerDetailModal id={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}
