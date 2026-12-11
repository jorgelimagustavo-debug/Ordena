import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { ArrowLeft, Check, ExternalLink, SearchX, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { date, dateTime, money, SUB_STATUS } from '@/lib/format'
import { Badge, Button, ButtonLink, buttonClass, Card, Checkbox, Empty, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Table, Textarea } from '@/components/ui'
import { useAction } from '@/components/gates'
import type { TenantRow } from './Tenants'

interface Ent { feature_key: string; kind: string; enabled: boolean; limit_value: number | null; source: string; used: number }
interface Detail { effective: Ent[]; exceptions: { id: string; feature_key: string; enabled: boolean | null; limit_value: number | null; unlimited: boolean
  reason: string; starts_at: string; expires_at: string | null; revoked_at: string | null; created_at: string }[] | null
  events: { type: string; from_status: string | null; to_status: string | null; payload: Record<string, unknown>; created_at: string }[] | null
  checkouts: { id: string; kind: string; amount: number; status: string; provider: string; created_at: string; approved_at: string | null }[] | null }

export default function TenantDetail() {
  const { id = '' } = useParams()
  const run = useAction()
  const list = useData<TenantRow[]>(() => supabase.rpc('admin_tenants_overview', { p_search: null }), [])
  const d = useData<Detail>(() => supabase.rpc('admin_tenant_entitlements', { p_tenant: id }), [id])
  const catalog = useData<{ key: string; name: string; kind: string }[]>(() => supabase.from('feature_catalog').select('key, name, kind').order('sort_order'), [])
  const versions = useData<{ id: string; version: number; status: string; price_monthly: number; plans: { name: string } }[]>(() =>
    supabase.from('plan_versions').select('id, version, status, price_monthly, plans(name)').neq('status', 'draft').order('created_at'), [])
  const [action, setAction] = useState<{ kind: string; reason: string; days?: number; status?: string } | null>(null)
  const [exc, setExc] = useState<{ feature: string; enabled: boolean; limit?: number; unlimited: boolean; expires?: string; reason: string } | null>(null)
  const [assign, setAssign] = useState<{ version: string; cycle: string; status: string; end?: string; price?: string; reason: string } | null>(null)
  // Motivo obrigatório para revogar exceção / aprovar cobrança manualmente (substitui o prompt() do navegador).
  const [ask, setAsk] = useState<{ title: string; label: string; confirm: string; reason: string; go: (reason: string) => Promise<void> } | null>(null)
  const t = list.data?.find((x) => x.id === id)
  const reload = () => { list.reload(); d.reload() }
  if (list.loading || d.loading) return <PageSkeleton label="Carregando estabelecimento…" stats={0} rows={4} />
  if (list.error || d.error) return <LoadError title="Não foi possível carregar o estabelecimento" message={list.error ?? d.error} onRetry={reload} />
  if (!t || !d.data) return (
    <Empty icon={SearchX} title="Estabelecimento não encontrado" action={<ButtonLink variant="secondary" to="/master/estabelecimentos"><ArrowLeft aria-hidden className="size-4" />Voltar aos estabelecimentos</ButtonLink>}>
      O endereço pode estar incompleto, ou o estabelecimento foi removido.
    </Empty>)
  const name = (k: string) => catalog.data?.find((c) => c.key === k)?.name ?? k
  const s = t.subscription

  async function doAction() {
    if (!action) return
    const r = action.kind === 'tenant_status'
      ? await run(() => supabase.rpc('admin_set_tenant_status', { p_tenant: id, p_status: action.status, p_reason: action.reason }), 'Status alterado')
      : await run(() => supabase.rpc('admin_subscription_action', { p_tenant: id, p_action: action.kind, p_reason: action.reason, p_days: action.days ?? null }), 'Assinatura atualizada')
    if (r !== undefined) { setAction(null); reload() }
  }
  async function grant() {
    if (!exc) return
    const r = await run(() => supabase.rpc('admin_grant_exception', { p_tenant: id, p_feature: exc.feature, p_enabled: exc.enabled, p_limit: exc.unlimited ? null : exc.limit ?? null,
      p_unlimited: exc.unlimited, p_expires_at: exc.expires ? new Date(exc.expires + 'T23:59:59').toISOString() : null, p_reason: exc.reason }), 'Exceção concedida')
    if (r) { setExc(null); reload() }
  }
  async function doAssign() {
    if (!assign) return
    const r = await run(() => supabase.rpc('admin_set_subscription', { p_tenant: id, p_plan_version: assign.version, p_cycle: assign.cycle, p_status: assign.status,
      p_period_end: assign.end ? new Date(assign.end + 'T23:59:59').toISOString() : null, p_price: assign.price ? Number(assign.price) : null, p_reason: assign.reason }), 'Assinatura atribuída')
    if (r) { setAssign(null); reload() }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t.name} subtitle={<>/{t.slug} · {t.owner_email} {t.is_test && <Badge tone="violet">teste</Badge>}</>}
        actions={<>
          {t.status === 'active' ? <Button variant="danger" onClick={() => setAction({ kind: 'tenant_status', status: 'suspended', reason: '' })}>Suspender estabelecimento</Button>
            : <Button onClick={() => setAction({ kind: 'tenant_status', status: 'active', reason: '' })}>Reativar estabelecimento</Button>}
          <a href={`/${t.slug}`} target="_blank" rel="noreferrer" className={buttonClass('secondary')}>Ver loja<ExternalLink aria-hidden className="size-4" /><span className="sr-only"> (abre em nova aba)</span></a></>} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Assinatura" className="lg:col-span-2" actions={<Button variant="secondary" onClick={() => setAssign({ version: '', cycle: 'monthly', status: 'active', reason: '' })}>Atribuir plano</Button>}>
          {!s ? <p className="text-sm text-stone-500">Sem assinatura.</p> : (
            <div className="space-y-2 text-sm">
              <p className="flex flex-wrap items-center gap-1.5 text-lg font-semibold text-ink">{s.plan} v{s.version} <Badge tone={SUB_STATUS[s.status]?.tone}>{SUB_STATUS[s.status]?.label}</Badge> {!s.is_valid && <Badge tone="red">sem acesso</Badge>}</p>
              <p className="tabular">{money(s.price)}/{s.cycle === 'yearly' ? 'ano' : 'mês'} · teste até {date(s.trial_ends_at)} · período até {date(s.period_end)} · tolerância até {date(s.grace_until)}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {[['extend_trial', 'Estender teste', 7], ['extend_period', 'Estender período', 30], ['mark_past_due', 'Marcar inadimplente', 5], ['suspend', 'Suspender assinatura'], ['reactivate', 'Reativar (cortesia)'], ['cancel', 'Cancelar']].map(([k, l, days]) =>
                  <Button key={k as string} variant="secondary" onClick={() => setAction({ kind: k as string, reason: '', days: days as number | undefined })}>{l}</Button>)}
              </div>
            </div>
          )}
        </Card>
        <Card title="Uso">
          <ul className="divide-y divide-stone-100 text-sm">{d.data.effective.filter((e) => e.kind === 'limit').map((e) => <li key={e.feature_key} className="flex justify-between gap-3 py-1.5"><span>{name(e.feature_key)}</span><span className="tabular">{e.used} / {e.enabled ? e.limit_value ?? '∞' : 0}</span></li>)}</ul>
        </Card>
      </div>
      <Card title="Direitos efetivos (motor de entitlements)" actions={<Button onClick={() => setExc({ feature: catalog.data?.[0]?.key ?? '', enabled: true, unlimited: false, reason: '' })}>Conceder exceção</Button>}>
        <div className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">{d.data.effective.map((e) => (
          <div key={e.feature_key} className="flex items-center justify-between gap-2 rounded-control px-2 py-1 odd:bg-stone-50">
            <span className={`flex min-w-0 items-center gap-1.5 ${e.enabled ? '' : 'text-stone-500'}`}>{e.enabled ? <Check aria-hidden className="size-4 shrink-0 text-success-600" /> : <X aria-hidden className="size-4 shrink-0" />}
              <span className="sr-only">{e.enabled ? 'liberado:' : 'bloqueado:'}</span>{name(e.feature_key)}{e.kind === 'limit' && e.enabled && `: ${e.limit_value ?? '∞'}`}</span>
            <Badge tone={e.source === 'exception' ? 'violet' : e.source === 'plan' ? 'stone' : 'red'}>{e.source}</Badge></div>))}</div>
      </Card>
      <Card title="Exceções administrativas">
        {!d.data.exceptions?.length ? <p className="text-sm text-stone-500">Nenhuma exceção concedida. O estabelecimento segue exatamente o plano contratado.</p> : (
          <Table head={['Recurso', 'Alteração', 'Motivo', 'Vigência', 'Status', '']}>{d.data.exceptions.map((x) => (
            <tr key={x.id}><td className="px-3 py-2">{name(x.feature_key)}</td><td className="px-3 py-2">{x.enabled === false ? 'bloqueado' : x.unlimited ? 'ilimitado' : x.limit_value !== null ? `limite ${x.limit_value}` : 'liberado'}</td>
              <td className="px-3 py-2 text-xs">{x.reason}</td><td className="px-3 py-2 text-xs">{dateTime(x.starts_at)} → {x.expires_at ? dateTime(x.expires_at) : 'sem fim'}</td>
              <td className="px-3 py-2">{x.revoked_at ? <Badge>revogada</Badge> : x.expires_at && new Date(x.expires_at) < new Date() ? <Badge>expirada</Badge> : <Badge tone="green">ativa</Badge>}</td>
              <td className="px-3 py-2">{!x.revoked_at && <Button variant="ghost" onClick={() => setAsk({ title: 'Revogar exceção', label: 'Motivo da revogação', confirm: 'Revogar', reason: '',
                go: async (reason) => { await run(() => supabase.rpc('admin_revoke_exception', { p_exception: x.id, p_reason: reason }), 'Revogada'); reload() } })}>Revogar</Button>}</td></tr>))}</Table>
        )}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Cobranças da plataforma">
          {!d.data.checkouts?.length ? <p className="text-sm text-stone-500">Nenhuma cobrança registrada.</p> :
          <Table head={['Data', 'Tipo', 'Valor', 'Meio', 'Status', '']}>{d.data.checkouts.map((c) => <tr key={c.id}><td className="px-3 py-2 text-xs">{dateTime(c.created_at)}</td><td className="px-3 py-2">{c.kind}</td>
            <td className="tabular px-3 py-2">{money(c.amount)}</td><td className="px-3 py-2">{c.provider}</td><td className="px-3 py-2"><Badge tone={c.status === 'approved' ? 'green' : c.status === 'pending' ? 'amber' : 'stone'}>{c.status}</Badge></td>
            <td className="px-3 py-2">{c.status === 'pending' && <Button variant="ghost" onClick={() => setAsk({ title: 'Aprovar cobrança manualmente', label: 'Pagamento recebido fora do gateway? Informe o motivo ou comprovante', confirm: 'Aprovar', reason: '',
              go: async (reason) => { await run(() => supabase.rpc('admin_approve_checkout', { p_checkout: c.id, p_reason: reason }), 'Aprovado'); reload() } })}>Aprovar manualmente</Button>}</td></tr>)}</Table>}
        </Card>
        <Card title="Histórico da assinatura">
          {!d.data.events?.length ? <p className="text-sm text-stone-500">Nenhum evento registrado.</p> :
          <ul tabIndex={0} aria-label="Eventos da assinatura" className="max-h-80 divide-y divide-stone-100 overflow-y-auto text-sm">{d.data.events.map((e, i) => <li key={i} className="flex justify-between gap-2 py-1.5"><span>{e.type}{e.to_status && ` → ${e.to_status}`}{typeof e.payload?.reason === 'string' && <span className="block text-xs text-stone-500">{e.payload.reason}</span>}</span><span className="shrink-0 text-xs text-stone-500">{dateTime(e.created_at)}</span></li>)}</ul>}
        </Card>
      </div>

      {ask && (
        <Modal open onClose={() => setAsk(null)} title={ask.title} footer={<Button disabled={ask.reason.trim().length < 3} onClick={async () => { const a = ask; setAsk(null); await a.go(a.reason.trim()) }}>{ask.confirm}</Button>}>
          <Field label={ask.label} hint="Obrigatório. Fica registrado na auditoria."><Textarea autoFocus value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} /></Field>
        </Modal>
      )}
      {action && (
        <Modal open onClose={() => setAction(null)} title="Confirmar operação administrativa" footer={<Button onClick={doAction} disabled={action.reason.trim().length < 3}>Confirmar</Button>}>
          {action.days !== undefined && <Field label="Dias"><Input type="number" min={1} value={action.days} onChange={(e) => setAction({ ...action, days: Number(e.target.value) })} /></Field>}
          <Field label="Motivo (obrigatório, fica na auditoria)"><Textarea value={action.reason} onChange={(e) => setAction({ ...action, reason: e.target.value })} /></Field>
        </Modal>
      )}
      {exc && (
        <Modal open onClose={() => setExc(null)} title="Conceder exceção" footer={<Button onClick={grant} disabled={exc.reason.trim().length < 3}>Conceder</Button>}>
          <p className="text-sm text-stone-600">A exceção não altera o plano contratado e pode ter prazo.</p>
          <Field label="Recurso ou limite"><Select value={exc.feature} onChange={(e) => setExc({ ...exc, feature: e.target.value })}>{catalog.data?.map((c) => <option key={c.key} value={c.key}>{c.name} ({c.kind === 'limit' ? 'limite' : 'recurso'})</option>)}</Select></Field>
          {catalog.data?.find((c) => c.key === exc.feature)?.kind === 'limit' ? (
            <div className="grid grid-cols-2 items-end gap-3"><Field label="Novo limite"><Input type="number" min={0} disabled={exc.unlimited} value={exc.limit ?? ''} onChange={(e) => setExc({ ...exc, limit: Number(e.target.value) })} /></Field>
              <Checkbox label="Ilimitado" checked={exc.unlimited} onChange={(v) => setExc({ ...exc, unlimited: v })} /></div>
          ) : <Field label="Efeito"><Select value={exc.enabled ? 'on' : 'off'} onChange={(e) => setExc({ ...exc, enabled: e.target.value === 'on' })}><option value="on">Liberar</option><option value="off">Bloquear</option></Select></Field>}
          <Field label="Expira em (opcional)"><Input type="date" value={exc.expires ?? ''} onChange={(e) => setExc({ ...exc, expires: e.target.value })} /></Field>
          <Field label="Motivo"><Textarea value={exc.reason} onChange={(e) => setExc({ ...exc, reason: e.target.value })} /></Field>
        </Modal>
      )}
      {assign && (
        <Modal open onClose={() => setAssign(null)} title="Atribuir plano (autorização administrativa)" footer={<Button onClick={doAssign} disabled={!assign.version || assign.reason.trim().length < 3}>Atribuir</Button>}>
          <p className="text-sm text-stone-600">Substitui a assinatura atual sem cobrança pelo gateway. Use para acordos comerciais e pagamentos recebidos por fora. Fica registrado.</p>
          <Field label="Versão do plano"><Select value={assign.version} onChange={(e) => setAssign({ ...assign, version: e.target.value })}><option value="">Selecione…</option>
            {versions.data?.map((v) => <option key={v.id} value={v.id}>{v.plans.name} v{v.version} — {money(v.price_monthly)} ({v.status})</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status"><Select value={assign.status} onChange={(e) => setAssign({ ...assign, status: e.target.value })}><option value="active">Ativa</option><option value="trialing">Teste</option></Select></Field>
            <Field label="Periodicidade"><Select value={assign.cycle} onChange={(e) => setAssign({ ...assign, cycle: e.target.value })}><option value="monthly">Mensal</option><option value="yearly">Anual</option></Select></Field>
            <Field label="Válida até" hint="Vazio = sem vencimento (ativa)"><Input type="date" value={assign.end ?? ''} onChange={(e) => setAssign({ ...assign, end: e.target.value })} /></Field>
            <Field label="Preço negociado (opcional)"><Input type="number" step="0.01" value={assign.price ?? ''} onChange={(e) => setAssign({ ...assign, price: e.target.value })} /></Field>
          </div>
          <Field label="Motivo"><Textarea value={assign.reason} onChange={(e) => setAssign({ ...assign, reason: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  )
}
