import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, Loader2, Lock, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { errorMessage } from '@/lib/errors'
import { fetchPublicPlans, type PublicPlan } from '@/lib/plans'
import { date, dateTime, money, SUB_STATUS } from '@/lib/format'
import {
  breakdownLines, cardPrice, cheapestWith, daysUntil, fmtPct, KIND_LABEL, limitText, overLimits, PAYING_KINDS,
  quoteChanged, type Cycle, type Quote,
} from '@/lib/pricing'
import { Badge, Button, Card, cn, confirmAction, LoadError, Modal, PageHeader, PageSkeleton, Textarea, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, useAction } from '@/components/gates'

interface Overview {
  subscription: null | { id: string; status: string; billing_cycle: string; contracted_price: number; trial_ends_at: string | null
    current_period_start: string | null; current_period_end: string | null; grace_until: string | null; cancel_at_period_end: boolean
    scheduled_plan_version_id: string | null; scheduled_billing_cycle: string | null; is_valid: boolean; plan_name: string; plan_code: string
    version: number; scheduled_plan_name: string | null; provider: string }
  can_manage: boolean
  pending_checkout: null | { id: string; amount: number; kind: string; provider: string; checkout_url: string | null; created_at: string; bonus_days?: number }
  exceptions: { feature_key: string; enabled: boolean | null; limit_value: number | null; unlimited: boolean; expires_at: string | null; reason: string }[]
  events: { type: string; from_status: string | null; to_status: string | null; created_at: string }[]
}
interface Pick { plan: PublicPlan; cycle: Cycle; subscribe: boolean; quote: Quote; notice?: string }
type RequestResult = Quote & { checkout_id?: string; requires_payment?: boolean; provider?: string; applied?: boolean; scheduled?: boolean }

const BLOCKED = ['suspended', 'expired', 'cancelled', 'incomplete']
const cycleWord = (c: string | null | undefined) => (c === 'yearly' ? 'ano' : 'mês')

export default function Subscription() {
  return <FeatureGate permission="subscription.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const tid = t.tenant.tenant_id
  const ov = useData<Overview>(() => supabase.rpc('get_subscription_overview', { p_tenant: tid }), [tid])
  const [plans, setPlans] = useState<PublicPlan[]>([])
  const [cycle, setCycle] = useState<Cycle>('monthly')
  const [pick, setPick] = useState<Pick | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')
  const deepLinkDone = useRef(false)
  const plansRef = useRef<HTMLElement>(null)
  useEffect(() => { fetchPublicPlans().then(setPlans).catch(() => setPlans([])) }, [])

  const sub = ov.data?.subscription ?? null
  const canManage = Boolean(ov.data?.can_manage)
  const trialing = sub?.status === 'trialing'
  const blocked = !sub || BLOCKED.includes(sub.status)
  const refreshRef = useRef(() => {})
  refreshRef.current = () => { ov.reload(); t.reload() }

  async function choose(plan: PublicPlan, subscribe: boolean, c: Cycle = cycle) {
    const q = await run<Quote>(() => supabase.rpc('quote_plan_change', { p_tenant: tid, p_plan: plan.id, p_cycle: c, p_subscribe: subscribe }))
    if (q) setPick({ plan, cycle: c, subscribe, quote: q })
  }

  // Atalho vindo de um recurso bloqueado: /assinatura?recurso=crm abre a revisão do plano mais barato que o libera
  useEffect(() => {
    const feature = params.get('recurso')
    if (deepLinkDone.current || !feature || !plans.length || !ov.data || !canManage) return
    deepLinkDone.current = true
    const target = cheapestWith(plans, feature)
    if (target && !(sub?.plan_code === target.code && sub.is_valid && !trialing)) void choose(target, trialing)
    else plansRef.current?.scrollIntoView({ behavior: 'smooth' })
    params.delete('recurso'); setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans, ov.data, canManage])

  if (ov.error && !ov.data) return <LoadError message={ov.error} onRetry={ov.reload} />
  if (ov.loading || !ov.data) return <PageSkeleton label="Carregando plano e assinatura…" stats={3} />
  const st = sub ? SUB_STATUS[sub.status] : null
  const currentPlan = plans.find((p) => p.code === sub?.plan_code)

  async function confirm() {
    if (!pick || busy) return
    const paying = PAYING_KINDS.includes(pick.quote.kind)
    setBusy(true)
    const { data, error } = await supabase.rpc('request_plan_change', {
      p_tenant: tid, p_plan: pick.plan.id, p_cycle: pick.cycle, p_subscribe: pick.subscribe,
      p_expected_amount: paying ? Number(pick.quote.amount) : null,
    })
    setBusy(false)
    if (error) {
      const nq = quoteChanged(error)
      if (nq) { setPick({ ...pick, quote: nq, notice: 'O valor mudou desde a cotação. Confira o novo total e confirme de novo.' }); return }
      toast(errorMessage(error), 'error'); return
    }
    const r = data as RequestResult
    setPick(null)
    if (r.applied) toast(r.bonus_days > 0 ? `Plano alterado, com ${r.bonus_days} dias extras pelo crédito que sobrou.` : 'Plano alterado')
    else if (r.scheduled) toast('Mudança agendada para o fim do período pago')
    else if (r.requires_payment && r.checkout_id) await pay(r.checkout_id, r.provider)
    refreshRef.current()
  }
  async function pay(checkoutId: string, provider?: string) {
    if (provider === 'simulator') { toast('Estabelecimento de teste: aprove o pagamento no Simulador do painel MASTER.'); return }
    const { data, error } = await supabase.functions.invoke('billing-checkout', { body: { checkout_id: checkoutId } })
    if (error || !data?.url) { toast('Pagamento online indisponível no momento. Tente novamente ou fale com o suporte.', 'error'); return }
    window.location.href = data.url
  }
  async function renew() {
    const r = await run<{ checkout_id: string; provider: string }>(() => supabase.rpc('request_renewal', { p_tenant: tid }))
    if (r) await pay(r.checkout_id, r.provider)
    refreshRef.current()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Plano e assinatura" />
      <PaymentReturn pending={!!ov.data.pending_checkout} active={sub?.status === 'active' && sub.is_valid} planName={sub?.plan_name} reload={() => refreshRef.current()} />

      {sub && <StatusBanner sub={sub} canManage={canManage}
        onSubscribe={() => currentPlan && choose(currentPlan, true, (sub.billing_cycle as Cycle) ?? 'monthly')}
        onReactivate={() => (currentPlan ? choose(currentPlan, false) : plansRef.current?.scrollIntoView({ behavior: 'smooth' }))}
        onRenew={renew} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Plano atual" className="lg:col-span-2">
          {!sub ? <p className="text-sm">Nenhuma assinatura. Escolha um plano abaixo.</p> : (
            <div className="space-y-2 text-sm">
              <p className="text-2xl font-semibold">{sub.plan_name} <span className="text-sm font-normal text-stone-500">v{sub.version}</span></p>
              <p className="flex flex-wrap items-center gap-2"><Badge tone={st?.tone}>{st?.label}</Badge>
                <span className="tabular">{money(sub.contracted_price)}/{cycleWord(sub.billing_cycle)}</span>
                <span className="text-stone-500">({trialing ? 'valor após o teste' : 'preço contratado'})</span></p>
              {sub.status === 'active' && sub.current_period_start && new Date(sub.current_period_start) > new Date() &&
                <p>Assinatura paga começa em <strong>{date(sub.current_period_start)}</strong>, quando o teste grátis termina.</p>}
              {sub.current_period_end && sub.status === 'active' && <p>Período pago até <strong>{date(sub.current_period_end)}</strong>.</p>}
              {sub.cancel_at_period_end && <p className="text-warning-800">Cancelamento agendado para {date(sub.current_period_end)}.</p>}
              {sub.scheduled_plan_name && <p className="text-warning-800">Mudança para <strong>{sub.scheduled_plan_name}</strong> ({sub.scheduled_billing_cycle === 'yearly' ? 'anual' : 'mensal'}) em {date(sub.current_period_end)}.</p>}
              {canManage && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {(sub.cancel_at_period_end || sub.scheduled_plan_version_id) && <Button variant="secondary" onClick={async () => { await run(() => supabase.rpc('undo_scheduled_change', { p_tenant: tid }), 'Alteração desfeita'); refreshRef.current() }}>Desfazer alteração agendada</Button>}
                  {sub.status === 'active' && <Button variant="secondary" onClick={renew}>Pagar renovação</Button>}
                  {['active', 'trialing', 'past_due', 'incomplete'].includes(sub.status) && !sub.cancel_at_period_end && <Button variant="ghost" onClick={() => setCancelOpen(true)}>Cancelar assinatura</Button>}
                </div>
              )}
            </div>
          )}
          {ov.data.pending_checkout && (
            <div className="mt-4 rounded-control border border-warning-200 bg-warning-50 p-3 text-sm">
              <p><strong>{KIND_LABEL[ov.data.pending_checkout.kind] ?? 'Cobrança'}</strong> aguardando pagamento de {money(ov.data.pending_checkout.amount)}. Os novos recursos são liberados quando o Mercado Pago confirmar o pagamento.</p>
              {canManage && <Button className="mt-2" onClick={() => pay(ov.data!.pending_checkout!.id, ov.data!.pending_checkout!.provider)}>Ir para pagamento</Button>}
            </div>
          )}
        </Card>
        <Card title="Uso">
          <div className="space-y-3">{['max_products', 'max_categories', 'max_employees', 'max_couriers'].map((k) => <LimitMeter key={k} limitKey={k} />)}</div>
          {ov.data.exceptions.length > 0 && <div className="mt-4 text-xs"><p className="font-medium">Liberações especiais</p>
            {ov.data.exceptions.map((e, i) => <p key={i} className="text-stone-600">{t.catalog[e.feature_key]?.name ?? e.feature_key}{e.unlimited ? ': ilimitado' : e.limit_value !== null ? `: ${e.limit_value}` : ''}{e.expires_at ? ` até ${date(e.expires_at)}` : ''}</p>)}</div>}
        </Card>
      </div>

      <Card title="Recursos do seu acesso">
        <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {Object.values(t.catalog).filter((f) => f.kind === 'feature').map((f) => (
            <li key={f.key} className="flex items-center gap-2">{t.hasFeature(f.key) ? <Check className="size-4 shrink-0 text-success-600" aria-label="Incluído" /> : <X className="size-4 shrink-0 text-stone-400" aria-label="Não incluído" />}
              <span className={t.hasFeature(f.key) ? '' : 'text-stone-400'}>{f.name}</span>
              {t.entitlements[f.key]?.source === 'exception' && <Badge tone="violet">especial</Badge>}</li>))}
        </ul>
      </Card>

      {canManage && (
        <section ref={plansRef} aria-labelledby="planos-titulo">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="planos-titulo" className="font-semibold">{trialing ? 'Assinar um plano' : blocked ? 'Reativar com um plano' : 'Mudar de plano'}</h2>
              <p className="text-xs text-stone-500">Assinatura fixa, sem comissão sobre os seus pedidos. Você confere o valor final antes de confirmar.</p>
            </div>
            <div className="inline-flex rounded-control border border-stone-300 bg-white p-1 text-sm" role="group" aria-label="Periodicidade">
              {(['monthly', 'yearly'] as const).map((c) => <button key={c} aria-pressed={cycle === c} onClick={() => setCycle(c)} className={cn('rounded-md px-3 py-1', cycle === c ? 'bg-ink text-white' : '')}>{c === 'monthly' ? 'Mensal' : 'Anual'}</button>)}
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => <PlanCard key={p.id} plan={p} cycle={cycle} current={sub?.plan_code === p.code} sub={sub} onChoose={choose} />)}
          </div>
        </section>
      )}

      <Card title="Histórico da assinatura">
        <ul className="space-y-1 text-sm">{ov.data.events.map((e, i) => <li key={i} className="flex justify-between gap-3"><span>{e.type.replaceAll('_', ' ')}{e.to_status && e.to_status !== e.from_status ? ` → ${SUB_STATUS[e.to_status]?.label ?? e.to_status}` : ''}</span><span className="text-xs text-stone-500">{dateTime(e.created_at)}</span></li>)}</ul>
      </Card>

      {pick && <ReviewModal pick={pick} busy={busy} onClose={() => setPick(null)} onConfirm={confirm} />}
      {cancelOpen && (
        <Modal open onClose={() => setCancelOpen(false)} title="Cancelar assinatura"
          footer={<><Button variant="secondary" onClick={() => setCancelOpen(false)}>Manter assinatura</Button>
            <Button variant="danger" onClick={async () => { if (!(await confirmAction({ title: 'Cancelar a assinatura?', message: 'O cancelamento será registrado agora.', confirmLabel: 'Cancelar assinatura', cancelLabel: 'Voltar', tone: 'danger' }))) return; await run(() => supabase.rpc('cancel_subscription', { p_tenant: tid, p_reason: reason }), 'Cancelamento registrado'); setCancelOpen(false); refreshRef.current() }}>Cancelar assinatura</Button></>}>
          <p className="text-sm">Em assinaturas pagas, o acesso continua até o fim do período já pago. Em teste, o cancelamento é imediato. Seus dados não são apagados.</p>
          <Textarea placeholder="Conte o motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Modal>
      )}
    </div>
  )
}

function StatusBanner({ sub, canManage, onSubscribe, onReactivate, onRenew }: {
  sub: NonNullable<Overview['subscription']>; canManage: boolean; onSubscribe: () => void; onReactivate: () => void; onRenew: () => void
}) {
  if (sub.status === 'trialing') {
    const left = daysUntil(sub.trial_ends_at)
    return (
      <Banner tone="blue" title={`Teste grátis do ${sub.plan_name}: ${left === 1 ? 'falta 1 dia' : `faltam ${left} dias`} (até ${dateTime(sub.trial_ends_at)})`}
        text="Assine agora e não perca o acesso. O período pago só começa quando o teste acabar, então você não perde nenhum dia grátis."
        action={canManage ? <Button onClick={onSubscribe}>Assinar agora</Button> : null} />
    )
  }
  if (sub.status === 'past_due') {
    return <Banner tone="amber" title="Pagamento em atraso" text={`Seu acesso continua até ${dateTime(sub.grace_until)}. Depois disso a loja é suspensa (os dados ficam guardados).`}
      action={canManage ? <Button onClick={onRenew}>Pagar {money(sub.contracted_price)}</Button> : null} />
  }
  if (BLOCKED.includes(sub.status)) {
    return <Banner tone="red" title="Recursos bloqueados e vitrine fora do ar" text="Seus produtos, clientes, cupons e histórico estão guardados. Reative um plano para voltar a usar tudo."
      action={canManage ? <Button onClick={onReactivate}>Reativar</Button> : null} />
  }
  if (sub.status === 'active' && sub.current_period_end) {
    return <Banner tone="green" title={`${sub.plan_name} ativo`} text={`Próxima renovação: ${money(sub.contracted_price)} em ${date(sub.current_period_end)}.`} />
  }
  return null
}

function Banner({ tone, title, text, action }: { tone: 'blue' | 'amber' | 'red' | 'green'; title: string; text: string; action?: ReactNode }) {
  const tones = { blue: 'border-info-200 bg-info-50', amber: 'border-warning-200 bg-warning-50', red: 'border-danger-200 bg-danger-50', green: 'border-success-200 bg-success-50' }
  return (
    <div role="status" className={cn('flex flex-wrap items-center justify-between gap-3 rounded-card border p-4', tones[tone])}>
      <div className="min-w-0"><p className="font-semibold text-stone-900">{title}</p><p className="text-sm text-stone-700">{text}</p></div>
      {action}
    </div>
  )
}

function PlanCard({ plan, cycle, current, sub, onChoose }: {
  plan: PublicPlan; cycle: Cycle; current: boolean; sub: Overview['subscription']; onChoose: (p: PublicPlan, subscribe: boolean) => void
}) {
  const cp = cardPrice(plan.version, cycle)
  const ent = (k: string) => plan.entitlements.find((e) => e.feature_key === k)
  const products = ent('max_products')
  const trialing = sub?.status === 'trialing'
  const blocked = !sub || BLOCKED.includes(sub.status)
  const sameCycle = (sub?.billing_cycle ?? 'monthly') === cycle
  const promo = Number(plan.version.promo_discount_pct)
  return (
    <div className={cn('flex flex-col rounded-card border bg-white p-4', current ? 'border-stone-900' : 'border-line')}>
      <p className="flex items-center gap-2 font-semibold">{plan.name} {current && <Badge>atual</Badge>} {plan.highlight && !current && <Badge tone="violet">{plan.highlight}</Badge>}</p>
      <div className="mt-1 min-h-14">
        {cp.saving > 0 && <p className="tabular text-xs text-stone-500 line-through">{money(cp.list)}</p>}
        <p className="tabular text-xl font-semibold">{money(cp.final)}<span className="text-xs font-normal text-stone-500">/{cycleWord(cycle)}</span></p>
        {cycle === 'yearly' && cp.saving > 0 && <p className="text-xs text-success-700">Economize {money(cp.saving)} ({fmtPct(cp.savingPct)}) · ≈ {money(cp.monthlyEquivalent)}/mês</p>}
        {promo > 0 && <Badge tone="green">Promoção −{fmtPct(promo)}</Badge>}
      </div>
      <p className="mt-1 text-xs text-stone-600">{plan.description}</p>
      <ul className="mt-2 space-y-0.5 text-xs text-stone-700">
        <li>{products?.enabled ? `Até ${limitText(products.limit_value)} produtos` : '—'}</li>
        <li className="flex flex-wrap items-center gap-x-3">{[['crm', 'CRM'], ['coupons', 'Cupons']].map(([k, n]) => <span key={k} className="inline-flex items-center gap-1">{ent(k)?.enabled
          ? <Check className="size-3.5 text-success-600" aria-label="Incluído:" /> : <X className="size-3.5 text-stone-400" aria-label="Não incluído:" />}{n}</span>)}</li>
      </ul>
      <div className="mt-auto space-y-2 pt-3">
        {trialing ? (<>
          <Button className="w-full" onClick={() => onChoose(plan, true)}>Assinar {plan.name}</Button>
          {!current && <Button className="w-full" variant="ghost" onClick={() => onChoose(plan, false)}>Testar no período grátis</Button>}
        </>) : blocked ? (
          <Button className="w-full" onClick={() => onChoose(plan, false)}>Reativar com {plan.name}</Button>
        ) : current && sameCycle ? (
          <Button className="w-full" variant="secondary" disabled>Seu plano atual</Button>
        ) : (
          <Button className="w-full" variant={current ? 'secondary' : 'primary'} onClick={() => onChoose(plan, false)}>{current ? `Mudar para ${cycle === 'yearly' ? 'anual' : 'mensal'}` : 'Escolher'}</Button>
        )}
      </div>
    </div>
  )
}

function ReviewModal({ pick, busy, onClose, onConfirm }: { pick: Pick; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const q = pick.quote
  const paying = PAYING_KINDS.includes(q.kind)
  const scheduled = q.kind === 'downgrade' || q.kind === 'cycle_change'
  const over = overLimits(q)
  const label = paying && Number(q.amount) > 0 ? `Confirmar e pagar ${money(q.amount)}` : scheduled ? 'Agendar mudança' : 'Confirmar'
  return (
    <Modal open onClose={onClose} title={`${KIND_LABEL[q.kind] ?? 'Alteração'}: ${pick.plan.name} ${pick.cycle === 'yearly' ? 'anual' : 'mensal'}`}
      footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button>{q.kind !== 'same' && <Button loading={busy} onClick={onConfirm}>{label}</Button>}</>}>
      {pick.notice && <p role="alert" className="rounded-control border border-warning-200 bg-warning-50 p-2 text-sm text-warning-800">{pick.notice}</p>}
      {q.kind === 'same' && <p className="text-sm">Este já é o seu plano e periodicidade atuais.</p>}
      {q.kind === 'trial_change' && <p className="text-sm">Durante o teste a troca é imediata e sem cobrança. O teste termina em <strong>{dateTime(q.trial_ends_at)}</strong>; para não perder o acesso, use <strong>Assinar</strong>.</p>}
      {q.kind !== 'same' && q.kind !== 'trial_change' && (
        <dl className="tabular space-y-1 text-sm">
          {breakdownLines(q).map((l) => (
            <div key={l.label} className={cn('flex justify-between gap-4', l.tone === 'discount' && 'text-success-700', l.tone === 'total' && 'border-t border-line pt-1 font-semibold', l.tone === 'muted' && 'text-stone-500')}>
              <dt>{l.label}</dt><dd>{l.value}</dd></div>))}
        </dl>
      )}
      <div className="space-y-1 text-sm text-stone-700">
        {q.kind === 'trial_conversion' && <p>O pagamento é feito agora e os recursos do {pick.plan.name} são liberados assim que ele for confirmado. O período pago começa em <strong>{date(q.effective_at)}</strong>, quando o teste termina, então você não perde nenhum dia grátis.</p>}
        {['new', 'reactivation', 'upgrade', 'renewal'].includes(q.kind) && (Number(q.amount) > 0
          ? <p>Vale a partir da confirmação do pagamento pelo Mercado Pago.</p>
          : <p>Sem cobrança: o crédito do período atual cobre o valor{q.bonus_days > 0 ? ` e a sobra vira ${q.bonus_days} dias extras no ${pick.plan.name}` : ''}. Vale na hora.</p>)}
        {scheduled && <p>Sem cobrança agora. A mudança vale em <strong>{date(q.effective_at)}</strong>, no fim do período já pago; até lá você mantém os recursos atuais.</p>}
        {q.next_charge?.at && q.next_charge.amount != null && q.kind !== 'trial_change' &&
          <p>Próxima renovação: <strong>{money(q.next_charge.amount)}</strong> em {date(q.next_charge.at)}.</p>}
      </div>
      {q.kind !== 'same' && (q.changes.gained.length > 0 || q.changes.lost.length > 0 || q.changes.limits.length > 0) && (
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          {q.changes.gained.length > 0 && <div><p className="font-medium text-success-700">Você ganha</p>
            <ul className="text-stone-700">{q.changes.gained.map((g) => <li key={g.key} className="flex items-center gap-1.5"><Check className="size-4 text-success-600" aria-hidden />{g.name}</li>)}</ul></div>}
          {q.changes.lost.length > 0 && <div><p className="font-medium text-warning-800">Fica bloqueado (dados guardados)</p>
            <ul className="text-stone-700">{q.changes.lost.map((g) => <li key={g.key} className="flex items-center gap-1.5"><Lock className="size-4 text-warning-800" aria-hidden />{g.name}</li>)}</ul></div>}
          {q.changes.limits.length > 0 && <div className="sm:col-span-2"><p className="font-medium">Limites</p>
            <ul className="text-stone-700">{q.changes.limits.map((l) => <li key={l.key}>{l.name}: {limitText(l.from)} → {limitText(l.to)} <span className="text-stone-500">(em uso: {l.used})</span></li>)}</ul></div>}
        </div>
      )}
      {over.length > 0 && <p className="rounded-control bg-warning-50 p-2 text-xs text-warning-800">Você já usa mais do que o novo limite em: {over.map((l) => l.name).join(', ')}. Nada é apagado, mas novos cadastros ficam bloqueados até você ficar dentro do limite.</p>}
      {paying && <p className="text-xs text-stone-500">Assinatura fixa, sem comissão sobre pedidos. O valor cobrado é exatamente o total acima.</p>}
    </Modal>
  )
}

/** Retorno do checkout: o navegador não confirma pagamento; só o webhook validado libera o plano. A tela consulta
 *  sozinha a cada 5 s (até 2 min) para mostrar a liberação assim que o Mercado Pago confirmar. */
function PaymentReturn({ pending, active, planName, reload }: { pending: boolean; active: boolean; planName?: string; reload: () => void }) {
  const [params] = useSearchParams()
  const isReturn = params.get('retorno') === 'mp'
  const [tries, setTries] = useState(0)
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useEffect(() => {
    if (!isReturn || !pending || tries >= 24) return
    const id = setTimeout(() => { reloadRef.current(); setTries((n) => n + 1) }, 5000)
    return () => clearTimeout(id)
  }, [isReturn, pending, tries])
  if (!isReturn) return null
  if (!pending && active) return <div role="status" className="rounded-control border border-success-200 bg-success-50 p-3 text-sm text-success-700">Pagamento confirmado. {planName ? `${planName} ativo` : 'Plano ativo'} e recursos liberados.</div>
  if (!pending) return <div role="status" className="rounded-control border border-line bg-stone-50 p-3 text-sm text-stone-700">Não recebemos a confirmação de um pagamento aprovado. Se o pagamento foi recusado, escolha o plano de novo para gerar outro link.</div>
  if (tries >= 24) return <div role="status" className="rounded-control border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">O Mercado Pago ainda não confirmou o pagamento. Os recursos são liberados automaticamente quando a confirmação chegar; você pode sair desta página.</div>
  return <div role="status" className="flex items-center gap-2 rounded-control border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800"><Loader2 className="size-4 animate-spin" aria-hidden /> Confirmando o pagamento com o Mercado Pago…</div>
}
