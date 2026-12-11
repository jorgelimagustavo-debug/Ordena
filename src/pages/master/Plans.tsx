import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { dateTime, money } from '@/lib/format'
import { Badge, Button, Card, Checkbox, confirmAction, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Textarea, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'
import { errorMessage } from '@/lib/errors'

interface Plan { id: string; code: string; name: string; description: string | null; highlight: string | null; is_active: boolean; is_public: boolean; sort_order: number; current_version_id: string | null }
interface Version { id: string; plan_id: string; version: number; status: 'draft' | 'published' | 'archived'; price_monthly: number; price_yearly: number | null
  yearly_discount_pct: number; promo_discount_pct: number; trial_days: number; notes: string | null; published_at: string | null; created_at: string }
interface Feature { key: string; kind: 'feature' | 'limit'; name: string; description: string | null; module: string; sort_order: number; is_active: boolean }
interface Ent { plan_version_id: string; feature_key: string; enabled: boolean; limit_value: number | null; config: Record<string, unknown> }

export default function Plans() {
  const run = useAction()
  const toast = useToast()
  const plans = useData<Plan[]>(() => supabase.from('plans').select('*').order('sort_order'), [])
  const versions = useData<Version[]>(() => supabase.from('plan_versions').select('*').order('version', { ascending: false }), [])
  const catalog = useData<Feature[]>(() => supabase.from('feature_catalog').select('*').order('sort_order'), [])
  const ents = useData<Ent[]>(() => supabase.from('plan_entitlements').select('*'), [])
  const subs = useData<{ plan_version_id: string }[]>(() => supabase.from('subscriptions').select('plan_version_id').eq('is_current', true), [])
  const [selected, setSelected] = useState<string | null>(null)
  const [newPlan, setNewPlan] = useState<{ code: string; name: string; description: string; price: string; yearly: string; trial: string } | null>(null)
  const [migrate, setMigrate] = useState<{ from: string; to: string; mode: string; reason: string } | null>(null)
  const [newFeature, setNewFeature] = useState<{ key: string; name: string; kind: 'feature' | 'limit'; module: string; description: string } | null>(null)

  const reload = () => { plans.reload(); versions.reload(); ents.reload(); subs.reload() }
  const subCount = useMemo(() => { const m = new Map<string, number>(); subs.data?.forEach((s) => m.set(s.plan_version_id, (m.get(s.plan_version_id) ?? 0) + 1)); return m }, [subs.data])
  const loadError = plans.error ?? versions.error ?? catalog.error ?? ents.error
  if (loadError) return <LoadError title="Não foi possível carregar os planos" message={loadError} onRetry={() => { reload(); catalog.reload() }} />
  if (!plans.data || !versions.data || !catalog.data || !ents.data) return <PageSkeleton label="Carregando planos…" stats={3} rows={2} />
  const version = versions.data.find((v) => v.id === selected) ?? null
  const plan = version ? plans.data.find((p) => p.id === version.plan_id) : null

  async function createPlan() {
    if (!newPlan) return
    const id = await run(() => supabase.rpc('admin_create_plan', { p_code: newPlan.code, p_name: newPlan.name, p_description: newPlan.description || null,
      p_price_monthly: Number(newPlan.price), p_price_yearly: newPlan.yearly ? Number(newPlan.yearly) : null, p_trial_days: Number(newPlan.trial || 0) }), 'Plano criado como rascunho')
    if (id) { setNewPlan(null); reload() }
  }
  async function newVersion(p: Plan) {
    const id = await run(() => supabase.rpc('admin_new_plan_version', { p_plan: p.id, p_from_version: p.current_version_id }), 'Nova versão em rascunho')
    if (typeof id === 'string') { reload(); setSelected(id) }
  }
  async function updatePlan(p: Plan, patch: Partial<Plan>) {
    await run(() => supabase.from('plans').update(patch).eq('id', p.id), 'Plano atualizado'); plans.reload()
  }
  async function doMigrate() {
    if (!migrate) return
    const n = await run(() => supabase.rpc('admin_migrate_subscriptions', { p_from_version: migrate.from, p_to_version: migrate.to, p_mode: migrate.mode, p_reason: migrate.reason }))
    if (n !== undefined) { toast(`${n} assinatura(s) migrada(s)`); setMigrate(null); reload() }
  }
  async function createFeature() {
    if (!newFeature) return
    const r = await run(() => supabase.from('feature_catalog').insert({ ...newFeature, description: newFeature.description || null }), 'Item adicionado ao catálogo')
    if (r !== undefined) { setNewFeature(null); catalog.reload() }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Planos e recursos" subtitle="Preços, recursos e limites são dados versionados. Uma versão publicada não muda: crie uma nova versão para alterar. Assinantes mantêm o contrato da versão que compraram."
        actions={<><Button variant="secondary" onClick={() => setNewFeature({ key: '', name: '', kind: 'feature', module: '', description: '' })}>Novo recurso</Button>
          <Button onClick={() => setNewPlan({ code: '', name: '', description: '', price: '', yearly: '', trial: '3' })}>Novo plano</Button></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        {plans.data.map((p) => {
          const vs = versions.data!.filter((v) => v.plan_id === p.id)
          return (
            <Card key={p.id} title={<span>{p.name} <span className="text-xs font-normal text-stone-500">({p.code})</span> {!p.is_active && <Badge tone="red">inativo</Badge>} {!p.is_public && <Badge>oculto</Badge>}</span>}
              actions={<Button variant="ghost" onClick={() => newVersion(p)}>Nova versão</Button>}>
              <ul className="space-y-1 text-sm">{vs.map((v) => (
                <li key={v.id}>
                  <button onClick={() => setSelected(v.id)} type="button" aria-pressed={selected === v.id} className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-control px-2 py-1 text-left hover:bg-stone-100 pointer-coarse:min-h-11 ${selected === v.id ? 'bg-stone-100 ring-1 ring-line-strong' : ''}`}>
                    <span>v{v.version} <Badge tone={v.status === 'published' ? 'green' : v.status === 'draft' ? 'amber' : 'stone'}>{v.status === 'published' ? 'publicada' : v.status === 'draft' ? 'rascunho' : 'arquivada'}</Badge>
                      {p.current_version_id === v.id && <Badge tone="orange">à venda</Badge>}</span>
                    <span className="tabular shrink-0 text-xs">{money(v.price_monthly)} · {subCount.get(v.id) ?? 0} assin.</span>
                  </button>
                </li>))}{!vs.length && <li className="text-stone-500">Sem versões.</li>}</ul>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-stone-100 pt-3">
                <Checkbox label="Ativo" checked={p.is_active} onChange={(v) => updatePlan(p, { is_active: v })} />
                <Checkbox label="Público (novas vendas)" checked={p.is_public} onChange={(v) => updatePlan(p, { is_public: v })} />
              </div>
            </Card>
          )
        })}
      </div>

      {version && plan && <VersionEditor key={version.id} plan={plan} version={version} catalog={catalog.data} ents={ents.data.filter((e) => e.plan_version_id === version.id)}
        subscribers={subCount.get(version.id) ?? 0} onChanged={reload} onMigrate={() => setMigrate({ from: version.id, to: plan.current_version_id ?? '', mode: 'next_renewal', reason: '' })} />}

      <Card title="Comparativo das versões à venda">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Comparativo das versões à venda">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-stone-500"><th scope="col" className="p-2">Recurso</th>{plans.data.filter((p) => p.current_version_id).map((p) => <th scope="col" key={p.id} className="p-2">{p.name}</th>)}</tr></thead>
            <tbody>{catalog.data.map((f) => (
              <tr key={f.key} className="border-t border-stone-100"><td className="p-2">{f.name}</td>
                {plans.data!.filter((p) => p.current_version_id).map((p) => {
                  const e = ents.data!.find((x) => x.plan_version_id === p.current_version_id && x.feature_key === f.key)
                  return <td key={p.id} className="tabular p-2">{!e?.enabled ? <span className="text-stone-400" aria-label="não incluso">—</span> : f.kind === 'limit' ? (e.limit_value ?? '∞') : <><Check aria-hidden className="size-4 text-success-700" /><span className="sr-only">incluso</span></>}</td>
                })}</tr>))}</tbody>
          </table>
        </div>
      </Card>

      {newPlan && (
        <Modal open onClose={() => setNewPlan(null)} title="Novo plano" footer={<Button onClick={createPlan} disabled={!newPlan.code || !newPlan.name || !newPlan.price}>Criar rascunho</Button>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Código" hint="a-z, 0-9, _ (estável)"><Input value={newPlan.code} onChange={(e) => setNewPlan({ ...newPlan, code: e.target.value.toLowerCase() })} /></Field>
            <Field label="Nome"><Input value={newPlan.name} onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })} /></Field>
            <Field label="Preço mensal (R$)"><Input type="number" step="0.01" value={newPlan.price} onChange={(e) => setNewPlan({ ...newPlan, price: e.target.value })} /></Field>
            <Field label="Preço anual (R$, opcional)"><Input type="number" step="0.01" value={newPlan.yearly} onChange={(e) => setNewPlan({ ...newPlan, yearly: e.target.value })} /></Field>
            <Field label="Dias de teste"><Input type="number" value={newPlan.trial} onChange={(e) => setNewPlan({ ...newPlan, trial: e.target.value })} /></Field>
          </div>
          <Field label="Descrição"><Textarea value={newPlan.description} onChange={(e) => setNewPlan({ ...newPlan, description: e.target.value })} /></Field>
        </Modal>
      )}
      {migrate && (
        <Modal open onClose={() => setMigrate(null)} title="Migrar assinantes desta versão" footer={<Button onClick={doMigrate} disabled={!migrate.to || migrate.reason.trim().length < 3}>Migrar</Button>}>
          <p className="text-sm text-stone-600">Somente o proprietário da plataforma pode migrar. Contratos vigentes não mudam de preço sem regra autorizada.</p>
          <Field label="Para a versão"><Select value={migrate.to} onChange={(e) => setMigrate({ ...migrate, to: e.target.value })}><option value="">Selecione…</option>
            {versions.data.filter((v) => v.status === 'published' && v.id !== migrate.from).map((v) => <option key={v.id} value={v.id}>{plans.data!.find((p) => p.id === v.plan_id)?.name} v{v.version} — {money(v.price_monthly)}</option>)}</Select></Field>
          <Field label="Quando"><Select value={migrate.mode} onChange={(e) => setMigrate({ ...migrate, mode: e.target.value })}>
            <option value="next_renewal">Na próxima renovação (novo preço vale a partir dela)</option>
            <option value="now_keep_price">Agora, mantendo o preço contratado (só os direitos mudam)</option></Select></Field>
          <Field label="Motivo"><Textarea value={migrate.reason} onChange={(e) => setMigrate({ ...migrate, reason: e.target.value })} /></Field>
        </Modal>
      )}
      {newFeature && (
        <Modal open onClose={() => setNewFeature(null)} title="Novo item do catálogo" footer={<Button onClick={createFeature} disabled={!/^[a-z][a-z0-9_]{1,62}$/.test(newFeature.key) || !newFeature.name || !newFeature.module}>Adicionar</Button>}>
          <p className="text-sm text-stone-600">A chave é estável e usada pelo código e pelo banco para checar o direito. Um recurso novo só tem efeito quando alguma parte do sistema o verificar.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Chave"><Input value={newFeature.key} onChange={(e) => setNewFeature({ ...newFeature, key: e.target.value.toLowerCase() })} /></Field>
            <Field label="Tipo"><Select value={newFeature.kind} onChange={(e) => setNewFeature({ ...newFeature, kind: e.target.value as 'feature' | 'limit' })}><option value="feature">Recurso</option><option value="limit">Limite</option></Select></Field>
            <Field label="Nome"><Input value={newFeature.name} onChange={(e) => setNewFeature({ ...newFeature, name: e.target.value })} /></Field>
            <Field label="Módulo"><Input value={newFeature.module} onChange={(e) => setNewFeature({ ...newFeature, module: e.target.value })} /></Field>
          </div>
          <Field label="Descrição"><Textarea value={newFeature.description} onChange={(e) => setNewFeature({ ...newFeature, description: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  )
}

function VersionEditor({ plan, version, catalog, ents, subscribers, onChanged, onMigrate }:
  { plan: Plan; version: Version; catalog: Feature[]; ents: Ent[]; subscribers: number; onChanged: () => void; onMigrate: () => void }) {
  const run = useAction()
  const toast = useToast()
  const draft = version.status === 'draft'
  const [v, setV] = useState(version)
  const [rows, setRows] = useState<Record<string, { enabled: boolean; limit: string; config: string }>>(() =>
    Object.fromEntries(catalog.map((f) => { const e = ents.find((x) => x.feature_key === f.key)
      return [f.key, { enabled: e?.enabled ?? false, limit: e?.limit_value == null ? '' : String(e.limit_value), config: e && Object.keys(e.config ?? {}).length ? JSON.stringify(e.config) : '' }] })))
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const { error } = await supabase.from('plan_versions').update({ price_monthly: Number(v.price_monthly), price_yearly: v.price_yearly === null || String(v.price_yearly) === '' ? null : Number(v.price_yearly),
        yearly_discount_pct: Number(v.yearly_discount_pct), promo_discount_pct: Number(v.promo_discount_pct), trial_days: Number(v.trial_days), notes: v.notes }).eq('id', v.id)
      if (error) throw error
      const payload = catalog.map((f) => {
        const r = rows[f.key]
        let config = {}
        if (r.config.trim()) { try { config = JSON.parse(r.config) } catch { throw new Error(`Configuração inválida em ${f.name} (JSON)`) } }
        return { plan_version_id: v.id, feature_key: f.key, enabled: r.enabled, limit_value: f.kind === 'limit' && r.limit !== '' ? Number(r.limit) : null, config }
      })
      const up = await supabase.from('plan_entitlements').upsert(payload)
      if (up.error) throw up.error
      toast('Rascunho salvo'); onChanged()
    } catch (e) { toast(errorMessage(e), 'error') } finally { setSaving(false) }
  }
  async function publish() {
    if (!(await confirmAction({ title: `Publicar ${plan.name} v${version.version}?`, message: 'Depois de publicada a versão não pode ser alterada, e ela passa a ser a versão vendida para novos clientes. Assinantes atuais continuam na versão deles.', confirmLabel: 'Publicar versão' }))) return
    await save()
    const r = await run(() => supabase.rpc('admin_publish_plan_version', { p_version: version.id }), 'Versão publicada')
    if (r !== undefined) onChanged()
  }
  async function discard() {
    if (!(await confirmAction({ title: 'Excluir este rascunho?', message: 'O rascunho desta versão será apagado. Versões publicadas não são afetadas.', confirmLabel: 'Excluir rascunho', tone: 'danger' }))) return
    const r = await run(() => supabase.from('plan_versions').delete().eq('id', version.id), 'Rascunho excluído')
    if (r !== undefined) onChanged()
  }

  const num = (k: keyof Version) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value as unknown as number })
  return (
    <Card title={<span>{plan.name} v{version.version} {draft ? <Badge tone="amber">rascunho — editável</Badge> : <Badge>somente leitura</Badge>}</span>}
      actions={<>{draft && <><Button variant="ghost" onClick={discard}>Excluir</Button><Button variant="secondary" loading={saving} onClick={save}>Salvar</Button><Button onClick={publish}>Publicar</Button></>}
        {!draft && subscribers > 0 && <Button variant="secondary" onClick={onMigrate}>Migrar {subscribers} assinante(s)</Button>}</>}>
      {version.published_at && <p className="mb-3 text-xs text-stone-500">Publicada em {dateTime(version.published_at)}</p>}
      <fieldset disabled={!draft} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-5">
          <Field label="Mensal (R$)"><Input type="number" step="0.01" value={v.price_monthly} onChange={num('price_monthly')} /></Field>
          <Field label="Anual (R$)" hint="vazio = calcula pelo desconto"><Input type="number" step="0.01" value={v.price_yearly ?? ''} onChange={num('price_yearly')} /></Field>
          <Field label="Desconto anual %"><Input type="number" value={v.yearly_discount_pct} onChange={num('yearly_discount_pct')} /></Field>
          <Field label="Promoção %"><Input type="number" value={v.promo_discount_pct} onChange={num('promo_discount_pct')} /></Field>
          <Field label="Dias de teste"><Input type="number" value={v.trial_days} onChange={num('trial_days')} /></Field>
        </div>
        <Field label="Notas internas"><Input value={v.notes ?? ''} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
          {catalog.map((f) => { const r = rows[f.key]; const set = (p: Partial<typeof r>) => setRows({ ...rows, [f.key]: { ...r, ...p } })
            return (
              <div key={f.key} className="flex min-h-11 flex-wrap items-center gap-2 border-b border-stone-100 py-1 text-sm">
                <input type="checkbox" className="size-4 shrink-0 accent-ink pointer-coarse:size-5" checked={r.enabled} onChange={(e) => set({ enabled: e.target.checked })} aria-label={f.name} />
                <span className="min-w-0 flex-1" title={f.description ?? f.key}>{f.name} <span className="text-xs text-stone-500">{f.key}</span></span>
                {f.kind === 'limit' && <Input className="w-24" type="number" min={0} placeholder="∞" value={r.limit} onChange={(e) => set({ limit: e.target.value })} disabled={!r.enabled || !draft} aria-label={`Limite ${f.name}`} />}
                {f.kind === 'feature' && (r.config || draft) && <Input className="w-36 sm:text-xs" placeholder='config {"level":…}' value={r.config} onChange={(e) => set({ config: e.target.value })} aria-label={`Config ${f.name}`} />}
              </div>
            ) })}
        </div>
      </fieldset>
    </Card>
  )
}
