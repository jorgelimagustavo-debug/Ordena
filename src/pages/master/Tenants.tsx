import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { date, money, SUB_STATUS } from '@/lib/format'
import { Badge, Button, Field, Input, Modal, PageHeader, Select, Spinner, Table } from '@/components/ui'
import { useAction } from '@/components/gates'

export interface TenantRow { id: string; name: string; slug: string; status: string; is_test: boolean; created_at: string; owner_email: string; whatsapp: string | null
  subscription: null | { id: string; status: string; plan: string; plan_code: string; version: number; cycle: string; price: number; trial_ends_at: string | null
    period_end: string | null; grace_until: string | null; cancel_at_period_end: boolean; is_valid: boolean }
  usage: Record<string, number> | null; members: number; orders_30d: number }

export default function Tenants() {
  const run = useAction()
  const [q, setQ] = useState('')
  const [showTest, setShowTest] = useState(false)
  const list = useData<TenantRow[]>(() => supabase.rpc('admin_tenants_overview', { p_search: q || null }), [q])
  const plans = useData<{ code: string; name: string }[]>(() => supabase.from('plans').select('code, name').eq('is_active', true).order('sort_order'), [])
  const [form, setForm] = useState<{ name: string; slug: string; email: string; plan: string; whatsapp: string } | null>(null)

  async function create() {
    if (!form) return
    const r = await run(() => supabase.rpc('admin_create_tenant', { p_name: form.name, p_slug: form.slug, p_owner_email: form.email, p_plan_code: form.plan, p_whatsapp: form.whatsapp || null }), 'Estabelecimento criado')
    if (r) { setForm(null); list.reload() }
  }
  const rows = (list.data ?? []).filter((t) => showTest || !t.is_test)
  return (
    <div>
      <PageHeader title="Estabelecimentos" actions={<>
        <Input aria-label="Buscar" placeholder="Buscar nome ou slug" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> mostrar testes</label>
        <Button onClick={() => setForm({ name: '', slug: '', email: '', plan: plans.data?.[0]?.code ?? 'basic', whatsapp: '' })}>Cadastrar</Button></>} />
      {list.loading ? <Spinner /> : (
        <Table head={['Estabelecimento', 'Proprietário', 'Plano', 'Assinatura', 'Uso', 'Pedidos 30d', 'Status']}>
          {rows.map((t) => {
            const s = t.subscription
            return <tr key={t.id}>
              <td className="px-3 py-2"><Link to={`/master/estabelecimentos/${t.id}`} className="font-medium hover:underline">{t.name}</Link> {t.is_test && <Badge tone="violet">teste</Badge>}<span className="block text-xs text-stone-500">/{t.slug} · desde {date(t.created_at)}</span></td>
              <td className="px-3 py-2 text-xs">{t.owner_email}</td>
              <td className="px-3 py-2">{s ? `${s.plan} v${s.version}` : '—'}<span className="tabular block text-xs text-stone-500">{s && `${money(s.price)}/${s.cycle === 'yearly' ? 'ano' : 'mês'}`}</span></td>
              <td className="px-3 py-2">{s ? <Badge tone={SUB_STATUS[s.status]?.tone}>{SUB_STATUS[s.status]?.label}</Badge> : '—'}{s?.cancel_at_period_end && <Badge tone="amber">cancela no fim</Badge>}</td>
              <td className="px-3 py-2 text-xs">{t.usage?.max_products ?? 0} produtos · {t.members} usuários</td>
              <td className="tabular px-3 py-2">{t.orders_30d}</td>
              <td className="px-3 py-2">{t.status === 'active' ? <Badge tone="green">ativo</Badge> : <Badge tone="red">{t.status}</Badge>}</td>
            </tr>
          })}
        </Table>
      )}
      {form && (
        <Modal open onClose={() => setForm(null)} title="Cadastrar estabelecimento" footer={<Button onClick={create}>Cadastrar</Button>}>
          <Field label="Nome"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Slug (endereço)"><Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} /></Field>
          <Field label="E-mail do proprietário" hint="A pessoa precisa ter criado uma conta na ORDENA."><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="WhatsApp"><Input value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} /></Field>
          <Field label="Plano (inicia no período de teste da versão vigente)"><Select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>{plans.data?.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Select></Field>
        </Modal>
      )}
    </div>
  )
}
