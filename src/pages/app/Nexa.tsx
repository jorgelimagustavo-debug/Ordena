import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Loader2, MessageCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { date, money } from '@/lib/format'
import {
  NEXA_STATE, NEXA_TONE, nexaActions, nexaChannelRows, nexaHiddenForRole, nexaStateText, normalizePhone, usageMeter, WHATSAPP_STATUS,
  type NexaChannelOverview, type NexaOverview, type NexaSettings,
} from '@/lib/nexa'
import { Alert, Badge, Button, Card, confirmAction, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Switch, Textarea, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'
import { ChannelOptionsCard, NexaInbox } from './NexaInbox'

// ORDENA NEXA: adicional pago, paralelo ao plano principal. Esta tela só mostra o que o banco devolve (nexa_overview)
// e pede ações por RPC; o acesso pago só existe depois do webhook próprio confirmar o pagamento no Mercado Pago.
export default function Nexa() {
  const t = useTenant()
  if (t.loading) return null
  if (nexaHiddenForRole(t.tenant.base_role) || !t.hasPermission('nexa.view')) {
    return (
      <div className="rounded-card border border-line bg-white p-8 text-center">
        <p className="font-medium">Seu perfil não tem acesso ao ORDENA NEXA</p>
        <p className="mt-1 text-sm text-stone-500">O proprietário da loja pode liberar o acesso na tela Equipe.</p>
      </div>
    )
  }
  return <Inner />
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const ov = useData<NexaOverview>(() => supabase.rpc('nexa_overview', { p_tenant: tid }), [tid])
  const [busy, setBusy] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')

  if (ov.error && !ov.data) return <LoadError message={ov.error} onRetry={ov.reload} />
  if (ov.loading || !ov.data) return <PageSkeleton label="Carregando ORDENA NEXA…" stats={3} />
  const d = ov.data
  const st = NEXA_STATE[d.state]
  const act = nexaActions(d)
  const price = d.offer?.price_monthly ?? null
  const priceChanges = d.subscription && price !== null && Number(d.subscription.contracted_price) !== Number(price)

  async function pay(checkoutId: string, provider: string, url: string | null) {
    if (provider === 'simulator') { toast('Loja de teste: aprove o pagamento do NEXA no Simulador do painel MASTER.'); return }
    if (url) { window.location.href = url; return }
    const { data, error } = await supabase.functions.invoke('nexa-billing-checkout', { body: { checkout_id: checkoutId } })
    if (error || !data?.url) { toast('Pagamento online indisponível no momento. Tente novamente ou fale com o suporte.', 'error'); return }
    window.location.href = data.url
  }
  async function checkout() {
    if (busy) return
    setBusy(true)
    try {
      const r = await run<{ checkout_id: string; provider: string; checkout_url?: string | null }>(
        () => supabase.rpc('nexa_request_checkout', { p_tenant: tid, p_expected_amount: price }))
      if (r) await pay(r.checkout_id, r.provider, r.checkout_url ?? null)
    } finally { setBusy(false); ov.reload() }
  }
  async function cancel() {
    const r = await run<{ status: string; access_until?: string }>(() => supabase.rpc('nexa_cancel', { p_tenant: tid, p_reason: reason.trim() || null }))
    if (r) toast(r.status === 'cancel_scheduled' ? `Cancelamento agendado. O NEXA continua ativo até ${date(r.access_until)}.` : 'Contratação do NEXA encerrada.')
    setCancelOpen(false); setReason(''); ov.reload()
  }
  async function undoCancel() {
    if (await run(() => supabase.rpc('nexa_undo_cancel', { p_tenant: tid }), 'Cancelamento desfeito. O NEXA continua ativo.')) ov.reload()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="ORDENA NEXA" subtitle="Atendente da sua loja no WhatsApp, contratado à parte do seu plano." />
      <PaymentReturn pending={d.state === 'pending_payment' || Boolean(d.pending_checkout)} active={d.has_access} reload={ov.reload} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Status" className="lg:col-span-2" actions={<Badge tone={st.tone}>{st.label}</Badge>}>
          <p className="text-sm text-stone-700">{nexaStateText(d, (v) => date(v))}</p>
          {d.subscription && d.subscription.last_payment_at && (
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
              <div><dt className="text-stone-500">Valor do ciclo atual</dt><dd className="tabular font-medium">{money(d.subscription.contracted_price)}/mês</dd></div>
              <div><dt className="text-stone-500">Período</dt><dd className="tabular">{date(d.subscription.current_period_start)} a {date(d.subscription.current_period_end)}</dd></div>
              <div><dt className="text-stone-500">Último pagamento</dt><dd className="tabular">{date(d.subscription.last_payment_at)}</dd></div>
            </dl>
          )}
          {priceChanges && d.state !== 'canceled' && price !== null && (
            <p className="mt-2 text-xs text-stone-500">A partir do próximo ciclo o valor é {money(price)}/mês. O ciclo já pago não muda.</p>
          )}
          {act.salesClosed && <Alert className="mt-3" tone="info" title="Contratações abertas em breve">O ORDENA NEXA ainda não está aceitando novas contratações. Esta página mostra as condições assim que forem liberadas.</Alert>}
          {!d.can_contract && (d.state === 'not_contracted' || d.state === 'canceled') && !act.salesClosed && (
            <p className="mt-3 text-sm text-stone-500">Somente o proprietário (ou quem ele liberar) pode contratar o NEXA.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {act.contract && price !== null && <Button onClick={checkout} loading={busy}>Contratar por {money(price)}/mês</Button>}
            {act.payPending && <Button onClick={checkout} disabled={busy}>Ir para o pagamento</Button>}
            {act.renew && price !== null && <Button onClick={checkout} disabled={busy}>Pagar renovação ({money(price)})</Button>}
            {act.undoCancel && <Button variant="secondary" onClick={undoCancel}>Manter o NEXA ativo</Button>}
            {act.cancel && <Button variant="secondary" onClick={() => setCancelOpen(true)}>Cancelar o NEXA</Button>}
          </div>
          {d.pending_checkout && (
            <p className="mt-3 text-xs text-stone-500">Cobrança pendente de {money(d.pending_checkout.amount)}, válida até {date(d.pending_checkout.expires_at)}. O acesso só é liberado depois da confirmação do pagamento.</p>
          )}
        </Card>

        <Card title="Condições">
          <ul className="space-y-2 text-sm text-stone-700">
            <li><span className="font-semibold text-ink">{price !== null ? `${money(price)}/mês` : 'Preço a definir'}</span>, cobrado mensalmente pelo Mercado Pago.</li>
            <li>Independente do plano principal: cancelar o NEXA não muda o seu plano, e mudar de plano não apaga nada do NEXA.</li>
            <li>Cancele quando quiser: o acesso continua até o fim do período já pago.</li>
            <li>Carência de {d.rules.grace_days} dias após o vencimento; depois disso o NEXA fica sem acesso até a renovação, sem apagar dados.</li>
            <li>Franquia mensal: {d.offer?.conversation_quota != null ? `${d.offer.conversation_quota.toLocaleString('pt-BR')} conversas` : 'conversas a definir'} e {d.offer?.ai_reply_quota != null ? `${d.offer.ai_reply_quota.toLocaleString('pt-BR')} respostas automáticas` : 'respostas automáticas a definir'}.</li>
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Consumo do mês">
          <UsageRow label="Conversas" used={d.usage.conversations_used} quota={d.usage.conversation_quota} />
          <UsageRow label="Respostas automáticas" used={d.usage.ai_replies_used} quota={d.usage.ai_reply_quota} />
          <p className="mt-2 text-xs text-stone-500">{d.rules.overage_policy === 'block' ? 'Ao atingir a franquia, o atendimento automático pausa até o próximo mês.' : 'Ao atingir a franquia, você recebe um aviso e o atendimento continua.'}</p>
        </Card>
        <WhatsAppCard ov={d} reload={ov.reload} />
        <Card title="O que já está pronto">
          <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
            <li>Contratação, pagamento, renovação e cancelamento do NEXA.</li>
            <li>Configuração inicial do atendente e pedido de conexão assistida do número.</li>
            <li>Atendimento automático preparado para o WhatsApp oficial: entende texto, áudio e foto e responde só com o cardápio, os horários e o status de pedido reais da loja.</li>
            <li>Passa para uma pessoa da equipe quando o cliente pede ou quando o assunto é pagamento.</li>
            <li>Central de atendimento: conversas, histórico, assumir/devolver e fila de quem precisa da equipe (inclusive comprovantes).</li>
            <li>Pedidos pelo WhatsApp (opcional): resumo com os valores do cardápio e pedido criado só quando o cliente responde SIM.</li>
          </ul>
          <p className="mt-2 text-xs text-stone-500">As respostas automáticas começam depois que a conexão do seu número estiver validada com a Meta.</p>
        </Card>
      </div>

      <ChannelCard tenantId={tid} />

      {d.can_manage && (
        <>
          <ChannelOptionsCard tenantId={tid} />
          <NexaInbox tenantId={tid} />
        </>
      )}

      {d.can_manage ? <SettingsCard ov={d} reload={ov.reload} /> : (
        <Card title="Configuração inicial"><p className="text-sm text-stone-500">Somente quem tem permissão para configurar o NEXA altera o atendente.</p></Card>
      )}

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancelar o ORDENA NEXA?"
        footer={<><Button variant="secondary" onClick={() => setCancelOpen(false)}>Voltar</Button><Button variant="danger" onClick={cancel}>Confirmar cancelamento</Button></>}>
        <p className="text-sm text-stone-700">
          {d.state === 'active'
            ? `O NEXA continua ativo até ${date(d.subscription?.current_period_end)} e não haverá nova cobrança. Seu plano principal não muda e a configuração fica salva.`
            : 'A contratação pendente é encerrada. Seu plano principal não muda e a configuração fica salva.'}
        </p>
        <Field label="Motivo (opcional)"><Textarea value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </div>
  )
}

function UsageRow({ label, used, quota }: { label: string; used: number; quota: number | null }) {
  const m = usageMeter(used, quota)
  return (
    <div className="mb-3">
      <div className="flex justify-between text-sm"><span>{label}</span><span className="tabular text-stone-600">{m.text}</span></div>
      {m.pct !== null && (
        <div className="mt-1 h-1.5 rounded-full bg-stone-100" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.pct}>
          <div className={`h-1.5 rounded-full ${m.pct >= 100 ? 'bg-danger-500' : m.pct >= 80 ? 'bg-warning-500' : 'bg-success-500'}`} style={{ width: `${m.pct}%` }} />
        </div>
      )}
    </div>
  )
}

function WhatsAppCard({ ov, reload }: { ov: NexaOverview; reload: () => void }) {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const [phone, setPhone] = useState(ov.whatsapp?.display_phone ?? '')
  const wa = ov.whatsapp
  const ws = wa ? WHATSAPP_STATUS[wa.status] ?? { label: wa.status, tone: 'stone' } : null
  async function request() {
    const p = normalizePhone(phone)
    if (!p) { toast('Telefone inválido. Use DDD e número.', 'error'); return }
    if (await run(() => supabase.rpc('nexa_request_whatsapp_setup', { p_tenant: t.tenant.tenant_id, p_display_phone: p }),
      'Pedido de conexão registrado. A equipe ORDENA entra em contato para concluir com a Meta.')) reload()
  }
  return (
    <Card title="WhatsApp da loja" actions={ws ? <Badge tone={ws.tone}>{ws.label}</Badge> : undefined}>
      <p className="flex items-start gap-2 text-sm text-stone-700"><MessageCircle className="mt-0.5 size-4 shrink-0 text-stone-400" aria-hidden />
        O NEXA usa o número próprio da sua loja (WhatsApp Business oficial). A conexão é assistida pela equipe ORDENA.</p>
      {wa?.display_phone && <p className="tabular mt-2 text-sm">Número: <span className="font-medium">{wa.display_phone}</span></p>}
      {wa?.last_error && <p className="mt-2 text-sm text-danger-700">{wa.last_error}</p>}
      {ov.can_manage && ov.has_access ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1"><Field label="Número da loja (com DDD)"><Input inputMode="tel" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} /></Field></div>
          <Button variant="secondary" onClick={request}>{wa ? 'Atualizar pedido' : 'Pedir conexão'}</Button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-stone-500">{ov.has_access ? 'Somente quem configura o NEXA pede a conexão.' : 'Disponível depois da contratação confirmada.'}</p>
      )}
    </Card>
  )
}

/** Indicadores reais do canal (conexão e consumo do mês por tipo de mensagem). Falha aqui não derruba a página. */
function ChannelCard({ tenantId }: { tenantId: string }) {
  const ch = useData<NexaChannelOverview>(() => supabase.rpc('nexa_channel_overview', { p_tenant: tenantId }), [tenantId])
  if (ch.error && !ch.data) return <Card title="Atendimento no WhatsApp"><LoadError message={ch.error} onRetry={ch.reload} /></Card>
  if (!ch.data) return <Card title="Atendimento no WhatsApp"><p className="text-sm text-stone-500">Carregando indicadores…</p></Card>
  const c = ch.data
  const rows = nexaChannelRows(c)
  const ws = c.connection ? WHATSAPP_STATUS[c.connection.status] ?? { label: c.connection.status, tone: 'stone' } : null
  return (
    <Card title="Atendimento no WhatsApp" actions={<Badge tone={ws?.tone ?? 'stone'}>{ws?.label ?? 'Não conectado'}</Badge>}>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-stone-500">Conversas com o atendente</dt><dd className="tabular text-lg font-semibold">{c.conversations.ai_active}</dd></div>
        <div><dt className="text-stone-500">Com a equipe</dt><dd className="tabular text-lg font-semibold">{c.conversations.human_active}</dd></div>
        <div><dt className="text-stone-500">Pedidos de atendimento humano abertos</dt><dd className="tabular text-lg font-semibold">{c.conversations.open_handoffs}</dd></div>
      </dl>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Uso da IA no mês</h3>
          <ul className="mt-1 space-y-1 text-sm">{rows.usage.map((r) => <li key={r.key} className="flex justify-between"><span>{r.label}</span><span className="tabular">{r.value.toLocaleString('pt-BR')}</span></li>)}</ul>
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Mensagens no mês</h3>
          <ul className="mt-1 space-y-1 text-sm">{rows.messages.map((r) => <li key={r.key} className="flex justify-between"><span>{r.label}</span><span className="tabular">{r.value.toLocaleString('pt-BR')}</span></li>)}</ul>
        </div>
      </div>
      {c.connection?.last_inbound_at && <p className="mt-3 text-xs text-stone-500">Última mensagem de cliente: {date(c.connection.last_inbound_at)}</p>}
      {rows.empty && <p className="mt-3 text-xs text-stone-500">Ainda não há atendimentos neste mês. Os números aparecem aqui assim que os clientes começarem a conversar com o atendente.</p>}
    </Card>
  )
}

const EMPTY: NexaSettings = { assistant_name: 'Assistente', tone: 'friendly', greeting: '', away_message: '', handoff_enabled: true, auto_reply_enabled: false }

function SettingsCard({ ov, reload }: { ov: NexaOverview; reload: () => void }) {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const [f, setF] = useState<NexaSettings>(ov.settings ?? EMPTY)
  const connected = ov.whatsapp?.status === 'connected'
  const canAuto = ov.has_access && connected
  async function save() {
    if (f.assistant_name.trim().length < 2) { toast('Dê um nome de 2 a 40 letras ao atendente.', 'error'); return }
    if (f.auto_reply_enabled && !(await confirmAction({ title: 'Ligar respostas automáticas?', message: 'O atendente passa a responder os clientes no WhatsApp da loja.', confirmLabel: 'Ligar' }))) return
    if (await run(() => supabase.rpc('nexa_save_settings', { p_tenant: t.tenant.tenant_id, p_settings: { ...f, greeting: f.greeting ?? '', away_message: f.away_message ?? '' } }), 'Configuração salva')) reload()
  }
  return (
    <Card title="Configuração inicial do atendente">
      <p className="mb-3 text-sm text-stone-500">Você pode preparar o atendente antes de contratar. Nada é enviado aos clientes até o NEXA estar ativo e o WhatsApp conectado.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do atendente"><Input value={f.assistant_name} maxLength={40} onChange={(e) => setF({ ...f, assistant_name: e.target.value })} /></Field>
        <Field label="Tom das respostas"><Select value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value as NexaSettings['tone'] })}>
          {Object.entries(NEXA_TONE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select></Field>
        <Field label="Mensagem de boas-vindas"><Textarea value={f.greeting ?? ''} maxLength={300} onChange={(e) => setF({ ...f, greeting: e.target.value })} /></Field>
        <Field label="Mensagem fora do horário"><Textarea value={f.away_message ?? ''} maxLength={300} onChange={(e) => setF({ ...f, away_message: e.target.value })} /></Field>
      </div>
      <div className="mt-3 space-y-3">
        <Switch label="Passar para uma pessoa da equipe quando o cliente pedir" checked={f.handoff_enabled} onChange={(v) => setF({ ...f, handoff_enabled: v })} />
        <Switch label="Respostas automáticas" description={canAuto ? 'O atendente responde os clientes no WhatsApp da loja.' : 'Disponível com o NEXA ativo e o WhatsApp conectado.'}
          checked={f.auto_reply_enabled} disabled={!canAuto} onChange={(v) => setF({ ...f, auto_reply_enabled: v })} />
      </div>
      <div className="mt-4"><Button onClick={save}>Salvar configuração</Button></div>
    </Card>
  )
}

/** Retorno do Mercado Pago: o navegador não confirma pagamento; só o webhook do NEXA libera. Consulta a cada 5 s (até 2 min). */
function PaymentReturn({ pending, active, reload }: { pending: boolean; active: boolean; reload: () => void }) {
  const [params] = useSearchParams()
  const isReturn = params.get('retorno') === 'mp'
  const [tries, setTries] = useState(0)
  const reloadRef = useRef(reload)
  useEffect(() => { reloadRef.current = reload })
  useEffect(() => {
    if (!isReturn || !pending || tries >= 24) return
    const id = setTimeout(() => { reloadRef.current(); setTries((n) => n + 1) }, 5000)
    return () => clearTimeout(id)
  }, [isReturn, pending, tries])
  if (!isReturn) return null
  if (!pending && active) return <div role="status" className="rounded-control border border-success-200 bg-success-50 p-3 text-sm text-success-700">Pagamento confirmado. ORDENA NEXA ativo.</div>
  if (!pending) return <div role="status" className="rounded-control border border-line bg-stone-50 p-3 text-sm text-stone-700">Não recebemos a confirmação de um pagamento aprovado. Se o pagamento foi recusado, gere um novo link nesta página.</div>
  if (tries >= 24) return <div role="status" className="rounded-control border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">O Mercado Pago ainda não confirmou o pagamento. O NEXA é liberado automaticamente quando a confirmação chegar; você pode sair desta página.</div>
  return <div role="status" className="flex items-center gap-2 rounded-control border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800"><Loader2 className="size-4 animate-spin" aria-hidden /> Confirmando o pagamento com o Mercado Pago…</div>
}
