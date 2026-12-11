import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { date, dateTime, money, SUB_STATUS } from '@/lib/format'
import { Alert, Badge, Button, Card, confirmAction, Field, Input, LoadError, PageHeader, Select, SkeletonList, Table, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'
import type { TenantRow } from './Tenants'

interface Overview { subscription: null | { status: string; plan_name: string; version: number; billing_cycle: string; contracted_price: number; is_valid: boolean
  trial_ends_at: string | null; current_period_end: string | null; grace_until: string | null; scheduled_plan_name: string | null }
  pending_checkout: null | { id: string; kind: string; amount: number; provider: string; created_at: string }
  events: { id: string; type: string; from_status: string | null; to_status: string | null; created_at: string; payload: Record<string, unknown> }[] }
interface Ent { feature_key: string; kind: string; enabled: boolean; limit_value: number | null; source: string; used: number }
interface MatrixRow { member_id: string; role: string; base_role: string; email: string; status: string; permissions: Record<string, { role: boolean; plan: boolean; effective: boolean }> }

/** Simulador: usa o mesmo motor da produção sobre estabelecimentos de teste e pagamentos simulados. */
export default function Simulator() {
  const run = useAction()
  const toast = useToast()
  const tenants = useData<TenantRow[]>(() => supabase.rpc('admin_tenants_overview', { p_search: null }), [])
  const plans = useData<{ id: string; code: string; name: string }[]>(() => supabase.from('plans').select('id, code, name').eq('is_active', true).order('sort_order'), [])
  const [tid, setTid] = useState('')
  const [name, setName] = useState('')
  const [planCode, setPlanCode] = useState('basic')
  const tests = (tenants.data ?? []).filter((t) => t.is_test)
  const tenant = tests.find((t) => t.id === tid)

  async function create() {
    const id = await run(() => supabase.rpc('sim_create_tenant', { p_name: name, p_plan_code: planCode }), 'Estabelecimento de teste criado')
    if (typeof id === 'string') { await tenants.reload(); setTid(id); setName('') }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Simulador de planos" subtitle="Executa o motor real (direitos, limites, cobrança, ciclo de vida) apenas em estabelecimentos marcados como teste. Nenhuma cobrança real é feita." />
      <Card title="1. Estabelecimento de teste">
        {tenants.error && <Alert tone="warning" className="mb-3" title="Não foi possível carregar os estabelecimentos de teste" action={<Button variant="secondary" onClick={tenants.reload}>Tentar de novo</Button>}>{tenants.error}</Alert>}
        {!tenants.loading && !tenants.error && !tests.length && <p className="mb-3 text-sm text-stone-500">Nenhum estabelecimento de teste ainda. Crie um abaixo: o simulador nunca age em lojas reais.</p>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-72"><Field label="Usar existente"><Select value={tid} onChange={(e) => setTid(e.target.value)}><option value="">Selecione…</option>
            {tests.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.subscription?.plan ?? 'sem plano'}</option>)}</Select></Field></div>
          <span className="pb-2 text-sm text-stone-500">ou</span>
          <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Loja Teste" /></Field>
          <Field label="Plano inicial"><Select value={planCode} onChange={(e) => setPlanCode(e.target.value)}>{plans.data?.map((p) => <option key={p.id} value={p.code}>{p.name}</option>)}</Select></Field>
          <Button onClick={create} disabled={name.trim().length < 2}>Criar teste</Button>
        </div>
        {tenant && <p className="mt-3 text-sm">Painel do estabelecimento: <Link className="font-medium underline" to={`/app/${tenant.slug}`}>/app/{tenant.slug}</Link> · Loja: <a className="underline" href={`/${tenant.slug}`} target="_blank" rel="noreferrer">/{tenant.slug}</a></p>}
      </Card>
      {tid && <SimTenant key={tid} tenantId={tid} plans={plans.data ?? []} onChanged={tenants.reload} toast={toast} />}
    </div>
  )
}

function SimTenant({ tenantId, plans, onChanged, toast }: { tenantId: string; plans: { id: string; code: string; name: string }[]; onChanged: () => void; toast: ReturnType<typeof useToast> }) {
  const run = useAction()
  const ov = useData<Overview>(() => supabase.rpc('get_subscription_overview', { p_tenant: tenantId }), [tenantId])
  const ents = useData<Ent[]>(() => supabase.rpc('get_my_entitlements', { p_tenant: tenantId }), [tenantId])
  const matrix = useData<MatrixRow[] | null>(() => supabase.rpc('sim_permission_matrix', { p_tenant: tenantId }), [tenantId])
  const [plan, setPlan] = useState('')
  const [cycle, setCycle] = useState('monthly')
  const [fill, setFill] = useState('100')
  const [log, setLog] = useState<string[]>([])
  const note = (s: string) => setLog((l) => [`${new Date().toLocaleTimeString('pt-BR')} — ${s}`, ...l].slice(0, 30))
  const reload = () => { ov.reload(); ents.reload(); matrix.reload(); onChanged() }

  async function change() {
    const r = await run(() => supabase.rpc('request_plan_change', { p_tenant: tenantId, p_plan: plan, p_cycle: cycle }))
    if (r) { note(`Pedido de mudança: ${JSON.stringify(r)}`); reload() }
  }
  async function approve(ok: boolean) {
    const c = ov.data?.pending_checkout; if (!c) return
    const r = await run(() => supabase.rpc(ok ? 'sim_approve_checkout' : 'sim_reject_checkout', { p_checkout: c.id }))
    if (r !== undefined) { note(ok ? `Pagamento simulado aprovado (${money(c.amount)})` : 'Pagamento simulado recusado'); reload() }
  }
  async function travel(target: string) {
    const r = await run(() => supabase.rpc('sim_time_travel', { p_tenant: tenantId, p_target: target }))
    if (r) { note(`Tempo avançado (${target}) → ${JSON.stringify(r)}`); reload() }
  }
  async function fillProducts() {
    const r = await run(() => supabase.rpc('sim_fill_products', { p_tenant: tenantId, p_count: Number(fill) })) as { created: number; blocked: boolean; message: string | null } | undefined
    if (r) { note(`Produtos criados: ${r.created}${r.blocked ? ` · bloqueado pelo limite: ${r.message}` : ''}`); reload() }
  }
  async function reset() {
    if (!(await confirmAction({ title: 'Apagar dados de teste?', message: 'Apagar pedidos, produtos, categorias, clientes, cupons e lançamentos deste estabelecimento de TESTE?', confirmLabel: 'Apagar dados de teste', tone: 'danger' }))) return
    const r = await run(() => supabase.rpc('sim_reset_tenant', { p_tenant: tenantId }), 'Dados de teste apagados')
    if (r !== undefined) { note('Dados de teste apagados'); reload() }
  }
  async function cancel() {
    const r = await run(() => supabase.rpc('cancel_subscription', { p_tenant: tenantId, p_reason: 'Simulação' }))
    if (r !== undefined) { note('Cancelamento solicitado (fim do período)'); reload() }
  }
  async function testUsers() {
    const r = await supabase.functions.invoke('admin-test-users', { body: { tenant_id: tenantId } })
    if (r.error) toast('Função admin-test-users indisponível (publique as Edge Functions).', 'error')
    else { note(`Usuários de teste: ${JSON.stringify(r.data)}`); reload() }
  }

  if (ov.loading) return <SkeletonList rows={3} label="Carregando simulação…" />
  if (ov.error || !ov.data) return <LoadError title="Não foi possível carregar a assinatura de teste" message={ov.error} onRetry={reload} />
  const s = ov.data.subscription
  const pc = ov.data.pending_checkout
  const permKeys = matrix.data?.[0] ? Object.keys(matrix.data[0].permissions).sort() : []
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="2. Assinatura">
          {s ? <div className="space-y-1 text-sm">
            <p className="flex flex-wrap items-center gap-1.5 text-lg font-semibold text-ink">{s.plan_name} v{s.version} <Badge tone={SUB_STATUS[s.status]?.tone}>{SUB_STATUS[s.status]?.label}</Badge></p>
            <p>Acesso aos recursos pagos: {s.is_valid ? <Badge tone="green">liberado</Badge> : <Badge tone="red">bloqueado</Badge>}</p>
            <p className="tabular">{money(s.contracted_price)} / {s.billing_cycle === 'yearly' ? 'ano' : 'mês'}</p>
            <p className="text-xs text-stone-500">Teste até {date(s.trial_ends_at)} · período até {date(s.current_period_end)} · tolerância até {date(s.grace_until)}</p>
            {s.scheduled_plan_name && <p className="text-xs">Agendado: {s.scheduled_plan_name} em {date(s.current_period_end)}</p>}
          </div> : <p className="text-sm text-stone-500">Sem assinatura.</p>}
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-stone-100 pt-3">
            <Select value={plan} onChange={(e) => setPlan(e.target.value)} className="w-full sm:w-36" aria-label="Plano"><option value="">Plano…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            <Select value={cycle} onChange={(e) => setCycle(e.target.value)} className="w-full sm:w-28" aria-label="Ciclo"><option value="monthly">Mensal</option><option value="yearly">Anual</option></Select>
            <Button onClick={change} disabled={!plan}>Contratar / mudar</Button>
            <Button variant="secondary" onClick={cancel}>Cancelar</Button>
          </div>
        </Card>
        <Card title="3. Pagamento simulado">
          {pc ? <div className="space-y-2 text-sm"><p>Cobrança pendente: <b className="tabular">{money(pc.amount)}</b> ({pc.kind}) · {dateTime(pc.created_at)}</p>
            <p className="text-xs text-stone-500">Os recursos só são liberados após a confirmação.</p>
            <div className="flex gap-2"><Button onClick={() => approve(true)}>Aprovar pagamento</Button><Button variant="danger" onClick={() => approve(false)}>Recusar</Button></div></div>
            : <p className="text-sm text-stone-500">Nenhuma cobrança pendente.</p>}
        </Card>
        <Card title="4. Linha do tempo">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => travel('trial_end')}>Fim do teste</Button>
            <Button variant="secondary" onClick={() => travel('mid_period')}>Meio do período</Button>
            <Button variant="secondary" onClick={() => travel('period_end')}>Vencimento</Button>
            <Button variant="secondary" onClick={() => travel('grace_end')}>Fim da tolerância</Button>
          </div>
          <p className="mt-2 text-xs text-stone-500">Ajusta as datas da assinatura de teste e roda a mesma rotina agendada da produção.</p>
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="5. Direitos efetivos e limites" actions={<div className="flex flex-wrap items-center justify-end gap-2"><Input className="w-20" type="number" min={1} value={fill} onChange={(e) => setFill(e.target.value)} aria-label="Quantidade de produtos" /><Button variant="secondary" onClick={fillProducts}>Criar produtos</Button><Button variant="ghost" onClick={reset}>Limpar dados</Button></div>}>
          {ents.error ? <Alert tone="warning" title="Não foi possível carregar os direitos">{ents.error}</Alert> :
          <ul className="grid gap-1 text-sm sm:grid-cols-2">{ents.data?.map((e) => (
            <li key={e.feature_key} className={`flex flex-wrap items-center gap-1.5 ${e.enabled ? '' : 'text-stone-500'}`}>{e.enabled ? <Check aria-hidden className="size-4 text-success-600" /> : <X aria-hidden className="size-4" />}<span className="sr-only">{e.enabled ? 'liberado:' : 'bloqueado:'}</span>{e.feature_key}{e.kind === 'limit' && e.enabled && <span className="tabular"> {e.used}/{e.limit_value ?? '∞'}</span>}{e.source === 'exception' && <Badge tone="violet">exceção</Badge>}</li>))}</ul>}
        </Card>
        <Card title="Registro da simulação">
          {!log.length && !ov.data.events.length ? <p className="text-sm text-stone-500">As ações desta simulação aparecem aqui.</p> :
          <ul tabIndex={0} aria-label="Registro da simulação" className="max-h-72 space-y-1 overflow-y-auto text-xs">{log.map((l, i) => <li key={i} className="break-all">{l}</li>)}
            {ov.data.events.slice(0, 15).map((e, i) => <li key={`${e.created_at}-${i}`} className="text-stone-500">{dateTime(e.created_at)} · {e.type}{e.to_status ? ` → ${e.to_status}` : ''}</li>)}</ul>}
        </Card>
      </div>
      <Card title="6. Matriz de permissões (plano × papel)" actions={<Button variant="secondary" onClick={testUsers}>Criar usuários de teste por papel</Button>}>
        {!matrix.data?.length ? <p className="text-sm text-stone-500">Sem membros.</p> : (
          <div className="overflow-x-auto">
            <Table head={['Permissão', ...matrix.data.map((m) => `${m.role}${m.status !== 'active' ? ' (revogado)' : ''}`)]}>
              {permKeys.map((k) => (
                <tr key={k}><td className="px-3 py-1 font-mono text-xs">{k}</td>
                  {matrix.data!.map((m) => { const p = m.permissions[k]
                    return <td key={m.member_id} className="px-3 py-1 text-center text-xs" title={`papel: ${p.role ? 'sim' : 'não'} · plano: ${p.plan ? 'sim' : 'não'}`}>
                      {p.effective ? <><Check aria-hidden className="mx-auto size-4 text-success-700" /><span className="sr-only">sim</span></> : p.role && !p.plan ? <span className="font-medium text-warning-800">plano</span> : <span className="text-stone-500" aria-label="não">—</span>}</td> })}</tr>))}
            </Table>
          </div>
        )}
        <p className="mt-2 text-xs text-stone-500">“plano” = o papel permite, mas o plano atual não libera o módulo.</p>
      </Card>
    </>
  )
}
