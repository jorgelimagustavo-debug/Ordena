import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { fetchPublicPlans, yearlyPrice, type PublicPlan } from '@/lib/plans'
import { date, dateTime, money, SUB_STATUS } from '@/lib/format'
import { Badge, Button, Card, cn, confirmAction, Modal, PageHeader, Spinner, Textarea, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, useAction } from '@/components/gates'

interface Overview {
  subscription: null | { id: string; status: string; billing_cycle: string; contracted_price: number; trial_ends_at: string | null
    current_period_end: string | null; grace_until: string | null; cancel_at_period_end: boolean; scheduled_plan_version_id: string | null
    scheduled_billing_cycle: string | null; is_valid: boolean; plan_name: string; plan_code: string; version: number; scheduled_plan_name: string | null; provider: string }
  can_manage: boolean
  pending_checkout: null | { id: string; amount: number; kind: string; provider: string; checkout_url: string | null; created_at: string }
  exceptions: { feature_key: string; enabled: boolean | null; limit_value: number | null; unlimited: boolean; expires_at: string | null; reason: string }[]
  events: { type: string; from_status: string | null; to_status: string | null; created_at: string }[]
}
interface Quote { kind: string; amount: number; credit: number; price: number; effective_at?: string }

const KIND: Record<string, string> = { new: 'Contratação', reactivation: 'Reativação', upgrade: 'Upgrade', downgrade: 'Downgrade', cycle_change: 'Mudança de periodicidade',
  trial_change: 'Troca durante o teste', renewal: 'Renovação', same: 'Plano atual' }

export default function Subscription() {
  return <FeatureGate permission="subscription.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const ov = useData<Overview>(() => supabase.rpc('get_subscription_overview', { p_tenant: tid }), [tid])
  const [plans, setPlans] = useState<PublicPlan[]>([])
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly')
  const [pick, setPick] = useState<{ plan: PublicPlan; quote: Quote } | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')
  useEffect(() => { fetchPublicPlans().then(setPlans) }, [])

  if (ov.loading || !ov.data) return <Spinner />
  const sub = ov.data.subscription
  const st = sub ? SUB_STATUS[sub.status] : null
  const refresh = () => { ov.reload(); t.reload() }

  async function choose(plan: PublicPlan) {
    const q = await run<Quote>(() => supabase.rpc('quote_plan_change', { p_tenant: tid, p_plan: plan.id, p_cycle: cycle }))
    if (q) setPick({ plan, quote: q })
  }
  async function confirm() {
    if (!pick) return
    const r = await run<Quote & { checkout_id?: string; requires_payment?: boolean; provider?: string; applied?: boolean; scheduled?: boolean }>(
      () => supabase.rpc('request_plan_change', { p_tenant: tid, p_plan: pick.plan.id, p_cycle: cycle }))
    setPick(null)
    if (!r) return
    if (r.applied) toast('Plano alterado')
    else if (r.scheduled) toast('Alteração agendada para o fim do período pago')
    else if (r.requires_payment && r.checkout_id) await pay(r.checkout_id, r.provider)
    refresh()
  }
  async function pay(checkoutId: string, provider?: string) {
    if (provider === 'simulator') { toast('Estabelecimento de teste: aprove o pagamento no Simulador do painel MASTER.'); return }
    const { data, error } = await supabase.functions.invoke('billing-checkout', { body: { checkout_id: checkoutId } })
    if (error || !data?.url) { toast('Pagamento online indisponível no momento. Tente novamente ou fale com o suporte.', 'error'); return }
    window.location.href = data.url
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Plano e assinatura" />
      <PaymentReturn />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Plano atual" className="lg:col-span-2">
          {!sub ? <p className="text-sm">Nenhuma assinatura. Escolha um plano abaixo.</p> : (
            <div className="space-y-2 text-sm">
              <p className="text-2xl font-semibold">{sub.plan_name} <span className="text-sm font-normal text-stone-500">v{sub.version}</span></p>
              <p className="flex flex-wrap items-center gap-2"><Badge tone={st?.tone}>{st?.label}</Badge>
                <span className="tabular">{money(sub.contracted_price)}/{sub.billing_cycle === 'yearly' ? 'ano' : 'mês'}</span>
                <span className="text-stone-500">(preço contratado)</span></p>
              {sub.status === 'trialing' && <p>Teste até <strong>{dateTime(sub.trial_ends_at)}</strong>. Contrate antes do fim para não perder o acesso.</p>}
              {sub.current_period_end && sub.status === 'active' && <p>Período pago até <strong>{date(sub.current_period_end)}</strong>.</p>}
              {sub.status === 'past_due' && <p className="text-amber-800">Pagamento em atraso. Acesso mantido até {dateTime(sub.grace_until)}.</p>}
              {['suspended', 'expired', 'cancelled', 'incomplete'].includes(sub.status) && <p className="text-red-700">Recursos bloqueados. Seus dados estão preservados — contrate um plano para reativar.</p>}
              {sub.cancel_at_period_end && <p className="text-amber-800">Cancelamento agendado para {date(sub.current_period_end)}.</p>}
              {sub.scheduled_plan_name && <p className="text-amber-800">Mudança para <strong>{sub.scheduled_plan_name}</strong> ({sub.scheduled_billing_cycle === 'yearly' ? 'anual' : 'mensal'}) em {date(sub.current_period_end)}.</p>}
              {ov.data.can_manage && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {(sub.cancel_at_period_end || sub.scheduled_plan_version_id) && <Button variant="secondary" onClick={async () => { await run(() => supabase.rpc('undo_scheduled_change', { p_tenant: tid }), 'Alteração desfeita'); refresh() }}>Desfazer alteração agendada</Button>}
                  {['active', 'past_due'].includes(sub.status) && <Button variant="secondary" onClick={async () => { const r = await run<{ checkout_id: string; provider: string }>(() => supabase.rpc('request_renewal', { p_tenant: tid })); if (r) await pay(r.checkout_id, r.provider); refresh() }}>Pagar renovação</Button>}
                  {['active', 'trialing', 'past_due', 'incomplete'].includes(sub.status) && !sub.cancel_at_period_end && <Button variant="ghost" onClick={() => setCancelOpen(true)}>Cancelar assinatura</Button>}
                </div>
              )}
            </div>
          )}
          {ov.data.pending_checkout && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              <p><strong>{KIND[ov.data.pending_checkout.kind]}</strong> aguardando pagamento de {money(ov.data.pending_checkout.amount)}. Os novos recursos são liberados após a confirmação.</p>
              {ov.data.can_manage && <Button className="mt-2" onClick={() => pay(ov.data!.pending_checkout!.id, ov.data!.pending_checkout!.provider)}>Ir para pagamento</Button>}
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
            <li key={f.key} className="flex items-center gap-2">{t.hasFeature(f.key) ? <span className="text-emerald-600">✓</span> : <span className="text-stone-300">✕</span>}
              <span className={t.hasFeature(f.key) ? '' : 'text-stone-400'}>{f.name}</span>
              {t.entitlements[f.key]?.source === 'exception' && <Badge tone="violet">especial</Badge>}</li>))}
        </ul>
      </Card>

      {ov.data.can_manage && (
        <section>
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Mudar de plano</h2>
            <div className="inline-flex rounded-lg border border-stone-300 bg-white p-1 text-sm">{(['monthly', 'yearly'] as const).map((c) => <button key={c} onClick={() => setCycle(c)} className={cn('rounded-md px-3 py-1', cycle === c ? 'bg-stone-900 text-white' : '')}>{c === 'monthly' ? 'Mensal' : 'Anual'}</button>)}</div></div>
          <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => {
              const current = sub?.plan_code === p.code
              const price = cycle === 'yearly' ? yearlyPrice(p.version) : p.version.price_monthly
              return (
                <div key={p.id} className={cn('rounded-xl border bg-white p-4', current ? 'border-stone-900' : 'border-stone-200')}>
                  <p className="font-semibold">{p.name} {current && <Badge>atual</Badge>}</p>
                  <p className="tabular text-xl font-semibold">{money(price)}<span className="text-xs font-normal text-stone-500">/{cycle === 'yearly' ? 'ano' : 'mês'}</span></p>
                  <p className="mt-1 text-xs text-stone-600">{p.description}</p>
                  <Button className="mt-3 w-full" variant={current ? 'secondary' : 'primary'} onClick={() => choose(p)}>{current ? 'Renovar/alterar ciclo' : 'Escolher'}</Button>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <Card title="Histórico da assinatura">
        <ul className="space-y-1 text-sm">{ov.data.events.map((e, i) => <li key={i} className="flex justify-between gap-3"><span>{e.type.replaceAll('_', ' ')}{e.to_status && e.to_status !== e.from_status ? ` → ${SUB_STATUS[e.to_status]?.label ?? e.to_status}` : ''}</span><span className="text-xs text-stone-500">{dateTime(e.created_at)}</span></li>)}</ul>
      </Card>

      {pick && (
        <Modal open onClose={() => setPick(null)} title={`${KIND[pick.quote.kind] ?? 'Alteração'}: ${pick.plan.name}`}
          footer={<><Button variant="secondary" onClick={() => setPick(null)}>Voltar</Button>{pick.quote.kind !== 'same' && <Button onClick={confirm}>Confirmar</Button>}</>}>
          {pick.quote.kind === 'same' && <p className="text-sm">Este já é o seu plano e periodicidade atuais.</p>}
          {pick.quote.kind === 'trial_change' && <p className="text-sm">Durante o período de teste a troca é imediata e sem cobrança.</p>}
          {['downgrade', 'cycle_change'].includes(pick.quote.kind) && <p className="text-sm">A mudança vale a partir de <strong>{date(pick.quote.effective_at)}</strong>, no fim do período já pago. Até lá você mantém os recursos atuais. Nenhum dado será apagado; itens acima dos novos limites ficam preservados, mas novos cadastros serão bloqueados.</p>}
          {['upgrade', 'new', 'reactivation', 'renewal'].includes(pick.quote.kind) && (
            <dl className="tabular space-y-1 text-sm">
              <div className="flex justify-between"><dt>Preço do plano</dt><dd>{money(pick.quote.price)}</dd></div>
              {pick.quote.credit > 0 && <div className="flex justify-between text-emerald-700"><dt>Crédito do período não usado</dt><dd>- {money(pick.quote.credit)}</dd></div>}
              <div className="flex justify-between font-semibold"><dt>A pagar agora</dt><dd>{money(pick.quote.amount)}</dd></div>
              <p className="pt-2 text-xs text-stone-500">Os recursos são liberados automaticamente após a confirmação do pagamento.</p>
            </dl>
          )}
        </Modal>
      )}
      {cancelOpen && (
        <Modal open onClose={() => setCancelOpen(false)} title="Cancelar assinatura"
          footer={<><Button variant="secondary" onClick={() => setCancelOpen(false)}>Manter assinatura</Button>
            <Button variant="danger" onClick={async () => { if (!confirmAction('Confirmar cancelamento?')) return; await run(() => supabase.rpc('cancel_subscription', { p_tenant: tid, p_reason: reason }), 'Cancelamento registrado'); setCancelOpen(false); refresh() }}>Cancelar assinatura</Button></>}>
          <p className="text-sm">Em assinaturas pagas, o acesso continua até o fim do período já pago. Em teste, o cancelamento é imediato. Seus dados não são apagados.</p>
          <Textarea placeholder="Conte o motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Modal>
      )}
    </div>
  )
}

/** Retorno do checkout: o navegador não confirma pagamento; só o webhook validado libera o plano. */
function PaymentReturn() {
  const [params] = useSearchParams()
  if (params.get('retorno') !== 'mp') return null
  return <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
    Recebemos seu retorno do Mercado Pago. Os recursos são liberados automaticamente assim que o pagamento for confirmado pelo Mercado Pago — isso pode levar alguns minutos. Recarregue a página para atualizar.</div>
}
