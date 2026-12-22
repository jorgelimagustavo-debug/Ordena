import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { date, dateTime, money } from '@/lib/format'
import { HIGHLIGHT_STAGE_LABEL, NEXA_STATE, nexaPendingTotal, validateOffer, type NexaAdminOverview, type NexaHighlightStage } from '@/lib/nexa'
import { Alert, Badge, Button, Card, confirmAction, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Stat, Switch, Table, Textarea, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'

// GESTÃO NEXA (NEXA MASTER): preço versionado, franquias, regras de suspensão, novas contratações e assinantes.
// Permissão independente (nexa_master_admins; o dono da plataforma é admin implícito). O banco recusa quem não for.
export default function NexaAdmin() {
  const run = useAction()
  const ov = useData<NexaAdminOverview>(() => supabase.rpc('nexa_admin_overview'), [])
  const [susp, setSusp] = useState<null | { id: string; name: string; suspend: boolean }>(null)
  const [reason, setReason] = useState('')

  if (ov.error && !ov.data) {
    return <LoadError title="GESTÃO NEXA indisponível" message={/acesso restrito/i.test(ov.error) ? 'Seu usuário não faz parte da gestão do ORDENA NEXA. O dono da plataforma pode incluir você.' : ov.error} onRetry={ov.reload} />
  }
  if (ov.loading || !ov.data) return <PageSkeleton label="Carregando GESTÃO NEXA…" stats={4} />
  const d = ov.data
  const i = d.indicators
  const current = d.versions.find((v) => v.status === 'published') ?? null

  async function applySuspension() {
    if (!susp) return
    if (await run(() => supabase.rpc('nexa_admin_set_suspension', { p_subscription: susp.id, p_suspend: susp.suspend, p_reason: reason.trim() }),
      susp.suspend ? 'Assinatura do NEXA suspensa' : 'Suspensão retirada')) { setSusp(null); setReason(''); ov.reload() }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="GESTÃO NEXA" subtitle="Adicional ORDENA NEXA: preço, franquias, regras e assinantes. Lojas de teste ficam fora dos indicadores." />
      {!d.can_edit && <Alert tone="info" title="Somente leitura">Seu acesso à gestão do NEXA é de acompanhamento.</Alert>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Contratado (mensal)" value={money(i.contracted_mrr)} hint={`${i.active_count} ativas · ${i.cancel_scheduled_count} com cancelamento agendado`} />
        <Stat label="Recebido no mês" value={money(i.received_month)} hint={`Total recebido: ${money(i.received_total)}${Number(i.refunded_total) > 0 ? ` · estornado: ${money(i.refunded_total)}` : ''}`} />
        <Stat label="Pendente" value={money(nexaPendingTotal(i))} hint={`Cobranças abertas ${money(i.pending_checkouts)} · em atraso ${money(i.overdue_amount)}`} />
        <Stat label="Inadimplência" value={i.past_due_count + i.suspended_count} hint={`${i.payment_pending_count} em carência · ${i.past_due_count} em atraso · ${i.suspended_count} suspensas`} />
      </div>
      {i.needs_review > 0 && <Alert tone="warning" title="Pagamentos para revisar">{i.needs_review} pagamento(s) chegaram fora do fluxo (duplicado, atrasado ou de assinatura suspensa) e não liberaram acesso sozinhos.</Alert>}

      <div className="grid gap-4 lg:grid-cols-2">
        <OfferCard current={current} canEdit={d.can_edit} reload={ov.reload} />
        <RulesCard s={d.settings} hasQuotas={Boolean(current && current.conversation_quota && current.ai_reply_quota)} canEdit={d.can_edit} reload={ov.reload} />
        <HighlightCard s={d.settings} canEdit={d.can_edit} reload={ov.reload} />
      </div>

      <Card title={`Assinantes (${d.subscribers.length})`}>
        {d.subscribers.length === 0 ? <p className="text-sm text-stone-500">Nenhuma loja contratou o NEXA ainda.</p> : (
          <Table head={['Loja', 'Status', 'Valor do ciclo', 'Vencimento', 'Pendente', '']}>
            {d.subscribers.map((s) => {
              const st = NEXA_STATE[s.state]
              const canSuspend = d.can_edit && !['canceled', 'pending_payment', 'suspended'].includes(s.state)
              const canLift = d.can_edit && s.state === 'suspended' && s.suspended_reason === 'admin'
              return (
                <tr key={s.subscription_id}>
                  <td><span className="font-medium">{s.tenant_name}</span>{s.is_test && <Badge tone="violet">teste</Badge>}<br /><span className="text-xs text-stone-500">/{s.tenant_slug}</span></td>
                  <td><Badge tone={st.tone}>{st.label}</Badge>{s.needs_review && <Badge tone="amber">revisar</Badge>}</td>
                  <td className="tabular">{money(s.contracted_price)}{s.version ? <span className="text-xs text-stone-500"> · v{s.version}</span> : null}</td>
                  <td className="tabular">{date(s.current_period_end)}</td>
                  <td className="tabular">{s.pending_amount ? money(s.pending_amount) : '—'}</td>
                  <td className="text-right">
                    {canSuspend && <Button variant="ghost" onClick={() => setSusp({ id: s.subscription_id, name: s.tenant_name, suspend: true })}>Suspender</Button>}
                    {canLift && <Button variant="ghost" onClick={() => setSusp({ id: s.subscription_id, name: s.tenant_name, suspend: false })}>Retirar suspensão</Button>}
                  </td>
                </tr>
              )
            })}
          </Table>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Histórico de versões">
          <ul className="divide-y divide-stone-100 text-sm">
            {d.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><span className="font-medium">v{v.version}</span> · {money(v.price_monthly)}/mês · {v.conversation_quota ?? '—'} conversas · {v.ai_reply_quota ?? '—'} respostas{v.notes ? <span className="text-stone-500"> · {v.notes}</span> : null}</span>
                <span className="text-xs text-stone-500">{v.status === 'published' ? <Badge tone="green">vigente</Badge> : `arquivada ${dateTime(v.archived_at)}`} · {v.subscribers} com acesso</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Operação">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-stone-500">WhatsApp administrativo (NEXA MASTER)</dt><dd>{d.whatsapp_master ? `${d.whatsapp_master.status}${d.whatsapp_master.display_phone ? ` · ${d.whatsapp_master.display_phone}` : ''}` : 'Não configurado'}</dd></div>
            <div><dt className="text-stone-500">Fila de eventos</dt><dd className="tabular">{d.queue.pending} na fila · {d.queue.processing} em processamento · {d.queue.dead} com falha definitiva</dd></div>
          </dl>
        </Card>
      </div>

      <Modal open={!!susp} onClose={() => setSusp(null)} title={susp?.suspend ? `Suspender o NEXA de ${susp?.name}?` : `Retirar a suspensão de ${susp?.name}?`}
        footer={<><Button variant="secondary" onClick={() => setSusp(null)}>Voltar</Button><Button variant={susp?.suspend ? 'danger' : 'primary'} onClick={applySuspension} disabled={reason.trim().length < 5}>Confirmar</Button></>}>
        <p className="text-sm text-stone-700">{susp?.suspend ? 'O acesso pago ao NEXA para na hora. Nada é apagado e o plano principal da loja não muda.' : 'Se ainda houver período pago, o acesso volta na hora.'}</p>
        <Field label="Motivo (obrigatório, fica na auditoria)"><Textarea value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </div>
  )
}

function OfferCard({ current, canEdit, reload }: { current: NexaAdminOverview['versions'][number] | null; canEdit: boolean; reload: () => void }) {
  const run = useAction()
  const toast = useToast()
  const [price, setPrice] = useState(current ? Number(current.price_monthly).toFixed(2).replace('.', ',') : '99,90')
  const [conv, setConv] = useState(current?.conversation_quota != null ? String(current.conversation_quota) : '')
  const [ai, setAi] = useState(current?.ai_reply_quota != null ? String(current.ai_reply_quota) : '')
  const [notes, setNotes] = useState('')
  async function publish() {
    const v = validateOffer(price, conv, ai)
    if (!v.ok) { toast(v.error, 'error'); return }
    if (!(await confirmAction({ title: 'Publicar nova versão do NEXA?', message: `${money(v.price)}/mês passa a valer para novas contratações e para as renovações a partir do próximo ciclo. Quem já pagou o ciclo atual não é afetado.`, confirmLabel: 'Publicar' }))) return
    if (await run(() => supabase.rpc('nexa_admin_publish_offer', { p_price: v.price, p_conversation_quota: v.conv, p_ai_reply_quota: v.ai, p_notes: notes.trim() || null }), 'Nova versão publicada')) { setNotes(''); reload() }
  }
  return (
    <Card title="Preço e franquias" actions={current ? <Badge tone="green">v{current.version} vigente</Badge> : undefined}>
      <p className="mb-3 text-sm text-stone-500">Cada mudança cria uma versão nova. O preço fica congelado no ciclo que a loja já pagou.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Preço mensal (R$)"><Input inputMode="decimal" value={price} disabled={!canEdit} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Conversas por mês"><Input inputMode="numeric" value={conv} disabled={!canEdit} placeholder="a definir" onChange={(e) => setConv(e.target.value)} /></Field>
        <Field label="Respostas automáticas por mês"><Input inputMode="numeric" value={ai} disabled={!canEdit} placeholder="a definir" onChange={(e) => setAi(e.target.value)} /></Field>
      </div>
      {canEdit && <>
        <div className="mt-3"><Field label="Observação (opcional)"><Input value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} /></Field></div>
        <div className="mt-4"><Button onClick={publish}>Publicar nova versão</Button></div>
      </>}
    </Card>
  )
}

function RulesCard({ s, hasQuotas, canEdit, reload }: { s: NexaAdminOverview['settings']; hasQuotas: boolean; canEdit: boolean; reload: () => void }) {
  const run = useAction()
  const [f, setF] = useState(s)
  const num = (k: 'grace_days' | 'suspend_after_days' | 'renewal_window_days' | 'checkout_expiry_hours') => (
    <Input inputMode="numeric" value={String(f[k])} disabled={!canEdit} onChange={(e) => setF({ ...f, [k]: Number(e.target.value.replace(/\D/g, '') || 0) })} />
  )
  async function save() {
    if (await run(() => supabase.rpc('nexa_admin_update_settings', { p_accepting_new: f.accepting_new, p_grace_days: f.grace_days,
      p_suspend_after_days: f.suspend_after_days, p_overage_policy: f.overage_policy, p_renewal_window_days: f.renewal_window_days,
      p_checkout_expiry_hours: f.checkout_expiry_hours }), 'Regras salvas')) reload()
  }
  return (
    <Card title="Regras">
      <Switch label="Aceitar novas contratações" description={hasQuotas ? 'Desligado, quem já assina continua normalmente; só novas contratações ficam pausadas.' : 'Defina as franquias da versão vigente antes de abrir as vendas.'}
        checked={f.accepting_new} disabled={!canEdit || (!hasQuotas && !f.accepting_new)} onChange={(v) => setF({ ...f, accepting_new: v })} />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Carência após o vencimento (dias)">{num('grace_days')}</Field>
        <Field label="Suspender após a carência (dias)">{num('suspend_after_days')}</Field>
        <Field label="Renovação abre antes do vencimento (dias)">{num('renewal_window_days')}</Field>
        <Field label="Validade da cobrança (horas)">{num('checkout_expiry_hours')}</Field>
        <Field label="Ao atingir a franquia"><Select value={f.overage_policy} disabled={!canEdit} onChange={(e) => setF({ ...f, overage_policy: e.target.value as 'block' | 'notify' })}>
          <option value="block">Pausar o atendimento automático</option>
          <option value="notify">Avisar e continuar</option>
        </Select></Field>
      </div>
      {canEdit && <div className="mt-4"><Button onClick={save}>Salvar regras</Button></div>}
    </Card>
  )
}

/** Destaque Estratégico: card no menu lateral e banner no Início das lojas sem NEXA. Só comunicação: não abre vendas. */
function HighlightCard({ s, canEdit, reload }: { s: NexaAdminOverview['settings']; canEdit: boolean; reload: () => void }) {
  const run = useAction()
  const [f, setF] = useState({ sidebar: s.highlight_sidebar, dashboard: s.highlight_dashboard, stage: s.highlight_stage })
  const changed = f.sidebar !== s.highlight_sidebar || f.dashboard !== s.highlight_dashboard || f.stage !== s.highlight_stage
  async function save() {
    if ((f.sidebar || f.dashboard) && !(s.highlight_sidebar || s.highlight_dashboard) && !(await confirmAction({ title: 'Mostrar o destaque nas lojas?',
      message: `As lojas sem NEXA passam a ver o selo "${HIGHLIGHT_STAGE_LABEL[f.stage]}". Isso não abre contratações nem cobra nada.`, confirmLabel: 'Mostrar' }))) return
    if (await run(() => supabase.rpc('nexa_admin_set_highlight', { p_sidebar: f.sidebar, p_dashboard: f.dashboard, p_stage: f.stage }), 'Destaque salvo')) reload()
  }
  return (
    <Card title="Destaque nas lojas">
      <p className="mb-3 text-sm text-stone-600">Aparece só para quem pode ver o NEXA na loja (nunca Garçom, Cozinha ou Entregador) e some quando a loja já tem o NEXA. Não abre contratações: isso continua em Regras.</p>
      <div className="space-y-3">
        <Switch label="Card no menu lateral" description="Discreto, acima de Sair." checked={f.sidebar} disabled={!canEdit} onChange={(v) => setF({ ...f, sidebar: v })} />
        <Switch label="Banner no Início" description="A loja pode dispensar; volta se o selo mudar." checked={f.dashboard} disabled={!canEdit} onChange={(v) => setF({ ...f, dashboard: v })} />
        <Field label="Selo"><Select value={f.stage} disabled={!canEdit} onChange={(e) => setF({ ...f, stage: e.target.value as NexaHighlightStage })}>
          <option value="development">{HIGHLIGHT_STAGE_LABEL.development}</option>
          <option value="coming_soon">{HIGHLIGHT_STAGE_LABEL.coming_soon}</option>
        </Select></Field>
      </div>
      {canEdit && <div className="mt-4"><Button onClick={save} disabled={!changed}>Salvar destaque</Button></div>}
    </Card>
  )
}
