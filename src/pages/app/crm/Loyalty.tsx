// Programa de pontos (CONNECT CRM): regra da loja, prêmios e números do mês. Banco: migration 0039 (loyalty_*).
// Liberado pelo recurso "crm" (PRO e MASTER). Ver: loyalty.view; configurar: loyalty.manage.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Gift, Pencil, Plus, Rocket } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useAction } from '@/components/gates'
import { Alert, Badge, Button, Card, Empty, Field, Input, LoadError, Modal, PageSkeleton, Select, Stat, Switch, Textarea } from '@/components/ui'
import { emptyReward, fmtPoints, KIND_LABEL, parseNum, rewardBenefit, rewardError, rewardPayload, ruleText, settingsError, toRewardForm,
  type LoyaltyOverview, type Reward, type RewardForm, type RewardKind } from '@/lib/loyalty'

/** Selo do plano, no padrão do card de referência. */
export function PlanBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-warning-300 bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-900">
      <Rocket className="size-3.5" aria-hidden />Disponível no PRO e MASTER</span>
  )
}
const CardTitle = () => <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><span className="inline-flex items-center gap-2">
  <Gift className="size-4 text-brand-600" aria-hidden />Programa de pontos</span><PlanBadge /></span>

export default function Loyalty() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const ov = useData<LoyaltyOverview>(() => supabase.rpc('loyalty_overview', { p_tenant: tid }), [tid])
  if (!t.can('loyalty.view')) return <Alert tone="info">Seu perfil não tem acesso ao programa de pontos. Peça ao proprietário a permissão "Ver saldo e extrato de pontos dos clientes".</Alert>
  if (ov.error && !ov.data) return <LoadError message={ov.error} onRetry={ov.reload} />
  if (!ov.data) return <PageSkeleton label="Carregando programa de pontos" stats={4} rows={3} />
  const d = ov.data
  return (
    <div className="space-y-4" data-testid="loyalty-page">
      <ProgramCard ov={d} onSaved={ov.reload} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Pontos ganhos no mês" value={fmtPoints(d.stats.earned_month).replace(/ pontos?$/, '')} hint="em pedidos entregues" />
        <Stat label="Pontos trocados no mês" value={fmtPoints(d.stats.redeemed_month).replace(/ pontos?$/, '')}
          hint={d.stats.redemptions_month === 1 ? '1 resgate' : `${d.stats.redemptions_month} resgates`} />
        <Stat label="Saldo em aberto" value={fmtPoints(d.stats.outstanding).replace(/ pontos?$/, '')} hint="somando todos os clientes" />
        <Stat label="Clientes com saldo" value={d.customers_with_balance} />
      </div>
      <RewardsCard rewards={d.rewards} onSaved={ov.reload} />
      <p className="text-xs text-stone-500">O saldo, o extrato e o resgate de cada cliente ficam no perfil dele, em <Link className="underline" to={`/app/${t.tenant.slug}/crm/clientes`}>Clientes</Link>.
        Pedidos entregues antes de ligar o programa não rendem pontos. Os pontos não expiram.</p>
    </div>
  )
}

function ProgramCard({ ov, onSaved }: { ov: LoyaltyOverview; onSaved: () => void }) {
  const t = useTenant()
  const run = useAction()
  const canManage = t.can('loyalty.manage')
  const s = ov.settings
  const [enabled, setEnabled] = useState(s.enabled)
  const [rate, setRate] = useState(String(s.points_per_real).replace('.', ','))
  const [min, setMin] = useState(String(s.min_order_value).replace('.', ','))
  const [busy, setBusy] = useState(false)
  // nova leitura do servidor (salvou ou outra pessoa alterou): o formulário acompanha
  const key = `${s.enabled}|${s.points_per_real}|${s.min_order_value}`
  const [seenKey, setSeenKey] = useState(key)
  if (seenKey !== key) { setSeenKey(key); setEnabled(s.enabled); setRate(String(s.points_per_real).replace('.', ',')); setMin(String(s.min_order_value).replace('.', ',')) }
  const error = settingsError(rate, min)
  const dirty = enabled !== s.enabled || parseNum(rate) !== Number(s.points_per_real) || parseNum(min || '0') !== Number(s.min_order_value)
  const save = async (nextEnabled = enabled) => {
    if (error) return
    setBusy(true)
    const r = await run(() => supabase.rpc('loyalty_save_settings', { p_tenant: t.tenant.tenant_id, p_enabled: nextEnabled, p_points_per_real: parseNum(rate),
      p_min_order_value: parseNum(min || '0') }),
      nextEnabled !== s.enabled ? (nextEnabled ? 'Programa de pontos ligado' : 'Programa de pontos desligado') : 'Regra salva')
    setBusy(false)
    if (r !== undefined) onSaved()
  }
  return (
    <Card title={<CardTitle />}>
      <div className="space-y-4" data-testid="loyalty-program">
        <Switch label="Ligar programa de pontos" checked={enabled} disabled={!canManage || busy}
          description="Cada pedido entregue rende pontos que o cliente troca pelos prêmios abaixo."
          onChange={(v) => { setEnabled(v); if (!error) void save(v) }} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Pontos por R$ 1 gasto" hint="Ex.: 1 = R$ 50 rendem 50 pontos">
            <Input inputMode="decimal" value={rate} disabled={!canManage} onChange={(e) => setRate(e.target.value)} data-testid="loyalty-rate" /></Field>
          <Field label="Pedido mínimo para pontuar (R$)" hint="0 = qualquer valor">
            <Input inputMode="decimal" value={min} disabled={!canManage} onChange={(e) => setMin(e.target.value)} data-testid="loyalty-min" /></Field>
        </div>
        {error ? <p className="text-sm text-danger-700" role="alert">{error}</p>
          : <p className="text-sm text-stone-600" data-testid="loyalty-rule">{ruleText({ points_per_real: parseNum(rate), min_order_value: parseNum(min || '0') })}</p>}
        {canManage ? <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" loading={busy} disabled={!dirty || !!error} onClick={() => void save()}>Salvar regra</Button>
          {s.enabled && s.enabled_at && <span className="text-xs text-stone-500">Ligado desde {new Date(s.enabled_at).toLocaleDateString('pt-BR')}</span>}
        </div> : <p className="text-xs text-stone-500">Somente leitura: a regra é configurada por quem tem a permissão "Configurar o programa de pontos e os prêmios".</p>}
      </div>
    </Card>
  )
}

function RewardsCard({ rewards, onSaved }: { rewards: Reward[]; onSaved: () => void }) {
  const t = useTenant()
  const run = useAction()
  const canManage = t.can('loyalty.manage')
  const [editing, setEditing] = useState<{ id: string | null; form: RewardForm } | null>(null)
  const toggle = async (r: Reward) => {
    const f = toRewardForm(r)
    const ok = await run(() => supabase.rpc('loyalty_save_reward', { p_tenant: t.tenant.tenant_id, p_id: r.id, ...rewardPayload({ ...f, is_active: !r.is_active }), p_sort_order: r.sort_order }),
      r.is_active ? 'Prêmio desativado' : 'Prêmio ativado')
    if (ok !== undefined) onSaved()
  }
  return (
    <Card title="Prêmios para troca" actions={canManage && <Button variant="secondary" onClick={() => setEditing({ id: null, form: emptyReward() })}><Plus className="size-4" aria-hidden />Novo prêmio</Button>}>
      {!rewards.length ? <Empty icon={Gift} title="Nenhum prêmio ainda">Cadastre o que o cliente pode trocar: desconto, entrega grátis ou um brinde no balcão.</Empty> : (
        <ul className="divide-y divide-stone-100" data-testid="loyalty-rewards">
          {rewards.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
              <div className="min-w-0">
                <p className="font-medium text-ink">{r.name} {!r.is_active && <Badge>desativado</Badge>}</p>
                <p className="text-sm text-stone-600">{rewardBenefit(r)}{r.kind !== 'gift' && ` · cupom vale ${r.valid_days} dia${r.valid_days === 1 ? '' : 's'}`}{r.description && ` · ${r.description}`}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="tabular rounded-full bg-brand-50 px-2.5 py-1 text-sm font-semibold text-brand-700">{fmtPoints(r.cost_points)}</span>
                {canManage && <>
                  <Button variant="ghost" className="px-2" aria-label={`Editar ${r.name}`} onClick={() => setEditing({ id: r.id, form: toRewardForm(r) })}><Pencil className="size-4" aria-hidden /></Button>
                  <Button variant="ghost" className="px-2 text-sm" onClick={() => void toggle(r)}>{r.is_active ? 'Desativar' : 'Ativar'}</Button>
                </>}
              </div>
            </li>))}
        </ul>
      )}
      {editing && <RewardEditor id={editing.id} initial={editing.form} sort={editing.id ? rewards.find((r) => r.id === editing.id)?.sort_order ?? 0 : rewards.length}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onSaved() }} />}
    </Card>
  )
}

function RewardEditor({ id, initial, sort, onClose, onSaved }: { id: string | null; initial: RewardForm; sort: number; onClose: () => void; onSaved: () => void }) {
  const t = useTenant()
  const run = useAction()
  const [f, setF] = useState(initial)
  const [busy, setBusy] = useState(false)
  const error = rewardError(f)
  const set = (p: Partial<RewardForm>) => setF((cur) => ({ ...cur, ...p }))
  const save = async () => {
    if (error) return
    setBusy(true)
    const ok = await run(() => supabase.rpc('loyalty_save_reward', { p_tenant: t.tenant.tenant_id, p_id: id, ...rewardPayload(f), p_sort_order: sort }), id ? 'Prêmio salvo' : 'Prêmio criado')
    setBusy(false)
    if (ok !== undefined) onSaved()
  }
  const coupon = f.kind !== 'gift'
  return (
    <Modal open onClose={onClose} title={id ? 'Editar prêmio' : 'Novo prêmio'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!!error} onClick={() => void save()}>{id ? 'Salvar' : 'Criar prêmio'}</Button></>}>
      <div className="space-y-3">
        <Field label="Nome do prêmio"><Input value={f.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: R$ 10 de desconto" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Custo em pontos"><Input inputMode="numeric" value={f.cost_points} onChange={(e) => set({ cost_points: e.target.value })} /></Field>
          <Field label="Tipo"><Select value={f.kind} onChange={(e) => set({ kind: e.target.value as RewardKind })}>
            {(Object.keys(KIND_LABEL) as RewardKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</Select></Field>
          {(f.kind === 'fixed' || f.kind === 'percent') && <Field label={f.kind === 'fixed' ? 'Valor do desconto (R$)' : 'Desconto (%)'}>
            <Input inputMode="decimal" value={f.value} onChange={(e) => set({ value: e.target.value })} /></Field>}
          {coupon && <Field label="Pedido mínimo para usar (R$)" hint="0 = qualquer valor"><Input inputMode="decimal" value={f.min_order_value} onChange={(e) => set({ min_order_value: e.target.value })} /></Field>}
          {coupon && <Field label="Validade do cupom (dias)"><Input inputMode="numeric" value={f.valid_days} onChange={(e) => set({ valid_days: e.target.value })} /></Field>}
        </div>
        <Field label="Descrição (opcional)"><Textarea rows={2} maxLength={200} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Ex.: lata 350 ml" /></Field>
        <p className="text-xs text-stone-500">{coupon ? 'No resgate, o ORDENA gera um cupom PTS- de uso único com estas regras, para o cliente usar no próximo pedido.'
          : 'No resgate, os pontos são descontados e a equipe entrega o brinde no balcão.'}</p>
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}

/** Card de Configurações da loja: atalho para o programa (PRO e MASTER) ou convite de upgrade (BASIC). */
export function LoyaltySettingsCard() {
  const t = useTenant()
  const has = t.hasFeature('crm')
  const canView = has && t.can('loyalty.view')
  const ov = useData<LoyaltyOverview | null>(async () => canView ? supabase.rpc('loyalty_overview', { p_tenant: t.tenant.tenant_id }) : { data: null, error: null },
    [t.tenant.tenant_id, canView])
  const on = !!ov.data?.settings.enabled
  return (
    <Card title={<CardTitle />}>
      <div className="space-y-3" data-testid="loyalty-settings-card">
        <Switch label="Ligar programa de pontos" checked={on} disabled description="Cada pedido entregue rende pontos que o cliente troca pelos prêmios." onChange={() => {}} />
        {!has ? <>
          <p className="text-sm text-stone-600">O programa de pontos faz parte do CONNECT CRM, dos planos PRO e MASTER.</p>
          {t.hasPermission('subscription.view') && <Link to={`/app/${t.tenant.slug}/assinatura?recurso=crm`} className="inline-flex rounded-control bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-stone-800">Ver planos e fazer upgrade</Link>}
        </> : !canView ? <p className="text-sm text-stone-600">Seu perfil não tem acesso ao programa de pontos.</p> : <>
          {ov.data && <p className="text-sm text-stone-600">{on ? ruleText(ov.data.settings) : 'Desligado. Ligue e cadastre os prêmios no CONNECT CRM.'}</p>}
          <Link to={`/app/${t.tenant.slug}/crm/pontos`} className="inline-flex rounded-control border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-800 hover:bg-stone-100">Abrir programa de pontos</Link>
        </>}
      </div>
    </Card>
  )
}
