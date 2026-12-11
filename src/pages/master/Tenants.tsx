import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { date, money, SUB_STATUS } from '@/lib/format'
import { Building2, Plus, Search } from 'lucide-react'
import { Badge, Button, Checkbox, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Table } from '@/components/ui'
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
  const hiddenTests = (list.data ?? []).length - rows.length
  const sub = (t: TenantRow) => t.subscription
  const statusBadge = (t: TenantRow) => t.status === 'active' ? <Badge tone="green">ativo</Badge> : <Badge tone="red">{t.status}</Badge>
  const subBadges = (s: TenantRow['subscription']) => s ? <><Badge tone={SUB_STATUS[s.status]?.tone}>{SUB_STATUS[s.status]?.label}</Badge>{s.cancel_at_period_end && <Badge tone="amber">cancela no fim</Badge>}</> : '—'
  return (
    <div className="space-y-4">
      <PageHeader title="Estabelecimentos" subtitle="Todos os estabelecimentos da plataforma, com plano, assinatura e uso."
        actions={<Button onClick={() => setForm({ name: '', slug: '', email: '', plan: plans.data?.[0]?.code ?? 'basic', whatsapp: '' })}><Plus aria-hidden className="size-4" />Cadastrar</Button>} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-full sm:w-72">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400" />
          <Input type="search" aria-label="Buscar" placeholder="Buscar nome ou slug" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <Checkbox label="Mostrar estabelecimentos de teste" checked={showTest} onChange={setShowTest} />
      </div>
      {list.loading ? <SkeletonList rows={4} label="Carregando estabelecimentos…" />
        : list.error ? <LoadError title="Não foi possível carregar os estabelecimentos" message={list.error} onRetry={list.reload} />
        : !rows.length ? (
          <Empty icon={Building2} title={q ? 'Nenhum estabelecimento encontrado' : 'Nenhum estabelecimento ainda'}
            action={!showTest && hiddenTests > 0 ? <Button variant="secondary" onClick={() => setShowTest(true)}>Mostrar {hiddenTests} de teste</Button> : undefined}>
            {q ? `Nada corresponde a “${q}”. Confira o nome ou o endereço (slug).` : 'Os estabelecimentos cadastrados na plataforma aparecem aqui.'}
          </Empty>
        ) : (<>
          <ul className="space-y-2 md:hidden" aria-label="Estabelecimentos">
            {rows.map((t) => { const s = sub(t)
              return (
                <li key={t.id}>
                  <Link to={`/master/estabelecimentos/${t.id}`} className="block rounded-card border border-line bg-white p-3 hover:border-line-strong">
                    <span className="flex items-start justify-between gap-2"><span className="min-w-0"><span className="block truncate font-semibold text-ink">{t.name}</span>
                      <span className="block truncate text-xs text-stone-500">/{t.slug} · {t.owner_email}</span></span>{statusBadge(t)}</span>
                    <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-stone-600">{t.is_test && <Badge tone="violet">teste</Badge>}
                      <span>{s ? `${s.plan} v${s.version} · ${money(s.price)}/${s.cycle === 'yearly' ? 'ano' : 'mês'}` : 'Sem assinatura'}</span>{subBadges(s)}</span>
                    <span className="mt-1 block text-xs text-stone-500">{t.usage?.max_products ?? 0} produtos · {t.members} usuários · {t.orders_30d} pedidos em 30 dias</span>
                  </Link>
                </li>)
            })}
          </ul>
          <div className="hidden md:block">
            <Table head={['Estabelecimento', 'Proprietário', 'Plano', 'Assinatura', 'Uso', 'Pedidos 30d', 'Status']}>
              {rows.map((t) => {
                const s = sub(t)
                return <tr key={t.id}>
                  <td className="px-3 py-2"><Link to={`/master/estabelecimentos/${t.id}`} className="inline-flex items-center font-medium text-ink hover:underline pointer-coarse:min-h-11">{t.name}</Link> {t.is_test && <Badge tone="violet">teste</Badge>}<span className="block text-xs text-stone-500">/{t.slug} · desde {date(t.created_at)}</span></td>
                  <td className="px-3 py-2 text-xs">{t.owner_email}</td>
                  <td className="px-3 py-2">{s ? `${s.plan} v${s.version}` : '—'}<span className="tabular block text-xs text-stone-500">{s && `${money(s.price)}/${s.cycle === 'yearly' ? 'ano' : 'mês'}`}</span></td>
                  <td className="px-3 py-2">{subBadges(s)}</td>
                  <td className="px-3 py-2 text-xs">{t.usage?.max_products ?? 0} produtos · {t.members} usuários</td>
                  <td className="tabular px-3 py-2">{t.orders_30d}</td>
                  <td className="px-3 py-2">{statusBadge(t)}</td>
                </tr>
              })}
            </Table>
          </div>
        </>)}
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
