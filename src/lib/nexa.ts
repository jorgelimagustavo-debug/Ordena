// ORDENA NEXA (adicional pago, paralelo ao plano principal): tipos e regras de exibição.
// A tela só EXIBE: quem decide acesso é o banco (private.nexa_has_access), que exige pagamento confirmado pelo webhook.

export type NexaState = 'not_contracted' | 'pending_payment' | 'active' | 'payment_pending' | 'past_due'
  | 'cancel_scheduled' | 'canceled' | 'suspended'

export interface NexaOverview {
  state: NexaState
  has_access: boolean
  can_contract: boolean
  can_manage: boolean
  offer: null | { version_id: string; version: number; price_monthly: number; currency: string
    conversation_quota: number | null; ai_reply_quota: number | null }
  accepting_new: boolean
  rules: { grace_days: number; suspend_after_days: number; renewal_window_days: number; overage_policy: 'block' | 'notify' }
  subscription: null | { id: string; status: string; contracted_price: number; current_period_start: string | null
    current_period_end: string | null; grace_until: string | null; cancel_at_period_end: boolean; canceled_at: string | null
    suspended_reason: 'non_payment' | 'admin' | 'payment_refunded' | null; last_payment_at: string | null; version: number | null }
  pending_checkout: null | { id: string; kind: string; amount: number; provider: string; checkout_url: string | null
    expires_at: string; created_at: string }
  usage: { month: string; conversations_used: number; ai_replies_used: number; conversation_quota: number | null; ai_reply_quota: number | null }
  whatsapp: null | { connection_mode: 'direct_cloud_api' | 'embedded_signup' | 'master_admin'; status: string
    display_phone: string | null; verified_at: string | null; last_error: string | null }
  settings: null | NexaSettings
}

export interface NexaSettings {
  assistant_name: string; tone: 'friendly' | 'formal' | 'casual'; greeting: string | null; away_message: string | null
  handoff_enabled: boolean; auto_reply_enabled: boolean; onboarding_done?: boolean
}

export const NEXA_STATE: Record<NexaState, { label: string; tone: string }> = {
  not_contracted: { label: 'Não contratado', tone: 'stone' },
  pending_payment: { label: 'Aguardando pagamento', tone: 'amber' },
  active: { label: 'Ativo', tone: 'green' },
  payment_pending: { label: 'Pagamento pendente', tone: 'amber' },
  past_due: { label: 'Em atraso', tone: 'red' },
  cancel_scheduled: { label: 'Cancelamento agendado', tone: 'amber' },
  canceled: { label: 'Cancelado', tone: 'stone' },
  suspended: { label: 'Suspenso', tone: 'red' },
}

export const NEXA_TONE: Record<NexaSettings['tone'], string> = { friendly: 'Simpático', formal: 'Formal', casual: 'Descontraído' }

export const WHATSAPP_STATUS: Record<string, { label: string; tone: string }> = {
  pending_setup: { label: 'Conexão solicitada', tone: 'amber' },
  connecting: { label: 'Conectando', tone: 'amber' },
  connected: { label: 'Conectado', tone: 'green' },
  disconnected: { label: 'Desconectado', tone: 'stone' },
  error: { label: 'Com erro', tone: 'red' },
}

const DAY = 86_400_000

/** O que a loja pode fazer agora (a tela só mostra; o banco valida de novo). */
export function nexaActions(ov: Pick<NexaOverview, 'state' | 'can_contract' | 'accepting_new' | 'subscription' | 'rules' | 'pending_checkout'>,
  now = Date.now()) {
  const s = ov.state
  const end = ov.subscription?.current_period_end ? new Date(ov.subscription.current_period_end).getTime() : null
  const inRenewalWindow = s === 'active' && end !== null && end - now <= ov.rules.renewal_window_days * DAY
  const adminSuspended = s === 'suspended' && ov.subscription?.suspended_reason === 'admin'
  const c = ov.can_contract
  return {
    contract: c && (s === 'not_contracted' || s === 'canceled') && ov.accepting_new,
    payPending: c && s === 'pending_payment',
    renew: c && (inRenewalWindow || s === 'payment_pending' || s === 'past_due' || (s === 'suspended' && !adminSuspended)),
    cancel: c && (['pending_payment', 'active', 'payment_pending', 'past_due'].includes(s) || (s === 'suspended' && !adminSuspended)),
    undoCancel: c && s === 'cancel_scheduled',
    adminSuspended,
    salesClosed: (s === 'not_contracted' || s === 'canceled') && !ov.accepting_new,
  }
}

/** Frase curta que explica o estado, com datas no fuso do navegador. */
export function nexaStateText(ov: Pick<NexaOverview, 'state' | 'subscription' | 'rules'>, fmtDate: (v: string) => string): string {
  const sub = ov.subscription
  const end = sub?.current_period_end ? fmtDate(sub.current_period_end) : null
  const grace = sub?.grace_until ? fmtDate(sub.grace_until) : null
  switch (ov.state) {
    case 'not_contracted': return 'O ORDENA NEXA ainda não foi contratado nesta loja.'
    case 'pending_payment': return 'Contratação iniciada. O acesso é liberado assim que o Mercado Pago confirmar o pagamento.'
    case 'active': return end ? `Ativo até ${end}. A renovação é mensal.` : 'Ativo.'
    case 'payment_pending': return `O período pago terminou${end ? ` em ${end}` : ''}. O acesso continua até ${grace ?? 'o fim da carência'}; pague a renovação para não interromper.`
    case 'past_due': return 'A carência terminou e o NEXA está sem acesso. Pague a renovação para voltar a usar; nada foi apagado.'
    case 'cancel_scheduled': return end ? `Cancelamento agendado: o acesso continua até ${end} e não haverá nova cobrança.` : 'Cancelamento agendado.'
    case 'canceled': return 'Assinatura do NEXA cancelada. Sua configuração continua salva se quiser contratar de novo.'
    case 'suspended':
      if (sub?.suspended_reason === 'admin') return 'Suspenso pela administração do ORDENA. Fale com o suporte.'
      if (sub?.suspended_reason === 'payment_refunded') return 'Suspenso porque o pagamento foi estornado. Pague a renovação para voltar a usar.'
      return 'Suspenso por falta de pagamento. Pague a renovação para voltar a usar; nada foi apagado.'
  }
}

/** Consumo do mês: percentual (0 a 100) e texto. Franquia nula = ainda não definida. */
export function usageMeter(used: number, quota: number | null) {
  if (quota === null || quota <= 0) return { pct: null as number | null, text: `${used.toLocaleString('pt-BR')} usados (franquia a definir)`, over: false }
  const pct = Math.min(100, Math.round((used / quota) * 100))
  return { pct, text: `${used.toLocaleString('pt-BR')} de ${quota.toLocaleString('pt-BR')}`, over: used > quota }
}

/** Telefone digitado -> formato aceito pelo banco (+ e 10 a 15 dígitos) ou null. Sem DDI, assume Brasil (55). */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  const full = raw.trim().startsWith('+') || digits.startsWith('55') ? digits : '55' + digits
  return /^[0-9]{12,15}$/.test(full) ? '+' + full : null
}

/** Garçom, Cozinha e Entregador nunca veem o NEXA (o banco também recusa). */
export function nexaHiddenForRole(baseRole: string | null | undefined) {
  return baseRole === 'waiter' || baseRole === 'kitchen' || baseRole === 'courier'
}

// ---- Gestão NEXA (MASTER) ----
export interface NexaAdminOverview {
  can_edit: boolean
  settings: { accepting_new: boolean; grace_days: number; suspend_after_days: number; overage_policy: 'block' | 'notify'
    renewal_window_days: number; checkout_expiry_hours: number; updated_at: string
    highlight_sidebar: boolean; highlight_dashboard: boolean; highlight_stage: NexaHighlightStage }
  versions: { id: string; version: number; price_monthly: number; conversation_quota: number | null; ai_reply_quota: number | null
    status: 'published' | 'archived'; notes: string | null; published_at: string; archived_at: string | null; subscribers: number }[]
  subscribers: { subscription_id: string; tenant_id: string; tenant_name: string; tenant_slug: string; is_test: boolean
    state: NexaState; status: string; contracted_price: number; current_period_end: string | null; cancel_at_period_end: boolean
    suspended_reason: string | null; last_payment_at: string | null; version: number | null; pending_amount: number | null
    needs_review: boolean }[]
  indicators: { contracted_mrr: number; active_count: number; cancel_scheduled_count: number; payment_pending_count: number
    past_due_count: number; suspended_count: number; pending_payment_count: number; canceled_count: number
    received_month: number; received_total: number; refunded_total: number; pending_checkouts: number; overdue_amount: number
    needs_review: number }
  whatsapp_master: null | { status: string; display_phone: string | null; verified_at: string | null }
  queue: { pending: number; processing: number; dead: number }
}

/** Valida o formulário de nova versão antes de enviar (o banco valida de novo). */
export function validateOffer(price: string, conv: string, ai: string): { ok: true; price: number; conv: number | null; ai: number | null } | { ok: false; error: string } {
  const p = Number(price.replace(',', '.'))
  if (!Number.isFinite(p) || p <= 0 || p > 10000 || Math.round(p * 100) !== p * 100) return { ok: false, error: 'Preço inválido (use até 2 casas decimais).' }
  const q = (v: string) => (v.trim() === '' ? null : Number(v))
  const c = q(conv); const a = q(ai)
  for (const v of [c, a]) if (v !== null && (!Number.isInteger(v) || v < 1 || v > 10_000_000)) return { ok: false, error: 'Franquia inválida (número inteiro a partir de 1).' }
  return { ok: true, price: p, conv: c, ai: a }
}

/** Indicadores sem lojas de teste: contratado (receita mensal), recebido e pendente. */
export function nexaPendingTotal(i: NexaAdminOverview['indicators']) {
  return Math.round((Number(i.pending_checkouts) + Number(i.overdue_amount)) * 100) / 100
}

// ---- Onda 2: canal WhatsApp e consumo real de IA (nexa_channel_overview) ----------------------------------------------
export interface NexaChannelOverview {
  month: string
  connection: { status: string; mode: string; display_phone: string | null; verified_at: string | null; last_error: string | null; last_inbound_at: string | null } | null
  ai_usage: { text: number; audio: number; image: number }
  conversations: { ai_active: number; human_active: number; open_handoffs: number }
  messages_month: { received: number; sent_by_ai: number; failed: number }
}

/** Linhas do card de indicadores: só números que vieram do banco (sem estimativa nem dado fictício). */
export function nexaChannelRows(c: NexaChannelOverview) {
  return {
    usage: [
      { key: 'text', label: 'Respostas de texto', value: c.ai_usage.text },
      { key: 'audio', label: 'Áudios entendidos', value: c.ai_usage.audio },
      { key: 'image', label: 'Fotos analisadas', value: c.ai_usage.image },
    ],
    messages: [
      { key: 'received', label: 'Mensagens recebidas', value: c.messages_month.received },
      { key: 'sent', label: 'Enviadas pelo atendente', value: c.messages_month.sent_by_ai },
      { key: 'failed', label: 'Falhas de envio', value: c.messages_month.failed },
    ],
    empty: c.ai_usage.text + c.ai_usage.audio + c.ai_usage.image + c.messages_month.received === 0,
  }
}

// ---- Onda 3: Central de atendimento (nexa_inbox / nexa_conversation_thread) --------------------------------------------
export type NexaHandoffKind = 'request' | 'payment_proof' | 'quota' | 'ai_error' | 'order'
export interface NexaInboxCounts { ai: number; human: number; closed: number; handoffs: number; payment_proofs: number }
export interface NexaInboxConversation {
  id: string; customer_name: string | null; customer_wa_id: string; status: 'ai_active' | 'human_active' | 'closed'; ai_paused: boolean
  lock_expires_at: string | null; locked_by_me: boolean; last_message_at: string; last_inbound_at: string | null; window_open: boolean
  last_message: { direction: 'in' | 'out'; sender_type: string; preview: string; created_at: string } | null
  handoff: { id: string; kind: NexaHandoffKind; reason: string; status: string } | null
  draft: { id: string; total: number; expires_at: string } | null
}
export interface NexaInboxHandoff {
  id: string; conversation_id: string; kind: NexaHandoffKind; reason: string; status: string; created_at: string; message_id: string | null
  assigned_to_me: boolean; customer_name: string | null; customer_wa_id: string
}
export interface NexaInbox { counts: NexaInboxCounts; handoffs: NexaInboxHandoff[]; conversations: NexaInboxConversation[] }
export interface NexaThreadMessage {
  id: string; direction: 'in' | 'out'; sender_type: 'customer' | 'ai' | 'human' | 'system'; type: 'text' | 'audio' | 'image' | 'unsupported'
  body: string | null; status: string; error: string | null; created_at: string; has_media: boolean; product_id: string | null; sender_name?: string | null
}
export interface NexaThread {
  conversation: { id: string; customer_name: string | null; customer_wa_id: string; status: NexaInboxConversation['status']; ai_paused: boolean
    lock_expires_at: string | null; locked_by_me: boolean; last_inbound_at: string | null; window_open: boolean }
  messages: NexaThreadMessage[]
  handoff: { id: string; kind: NexaHandoffKind; reason: string; status: string; created_at: string; message_id: string | null } | null
  drafts: { id: string; status: string; total: number; summary: string; created_at: string; expires_at: string; error: string | null; order_number: number | null }[]
}
export type NexaInboxFilter = 'all' | 'ai' | 'human' | 'handoffs' | 'closed'

const HANDOFF_KIND: Record<NexaHandoffKind, string> = {
  request: 'Pediu atendimento', payment_proof: 'Comprovante de pagamento', quota: 'Franquia atingida', ai_error: 'Falha da IA', order: 'Pedido',
}
export function handoffKindLabel(kind: string): string { return HANDOFF_KIND[kind as NexaHandoffKind] ?? 'Atendimento' }

export const CONVERSATION_STATUS: Record<NexaInboxConversation['status'], { label: string; tone: string }> = {
  ai_active: { label: 'IA ativa', tone: 'green' }, human_active: { label: 'Com a equipe', tone: 'amber' }, closed: { label: 'Encerrada', tone: 'stone' },
}

export function messageSenderLabel(m: Pick<NexaThreadMessage, 'direction' | 'sender_type'> & { sender_name?: string | null }, customerName: string | null): string {
  if (m.direction === 'in') return customerName || 'Cliente'
  if (m.sender_type === 'ai') return 'Atendente virtual'
  if (m.sender_type === 'human') return m.sender_name ? `${m.sender_name} (equipe)` : 'Equipe'
  return 'Sistema'
}

export function nexaWindowText(open: boolean): string {
  return open ? 'Você pode responder por aqui.'
    : 'Fora da janela de 24 horas do WhatsApp: o cliente precisa mandar uma nova mensagem para a equipe responder.'
}

export function inboxFilterCounts(c: NexaInboxCounts): Record<NexaInboxFilter, number> {
  return { all: c.ai + c.human, ai: c.ai, human: c.human, handoffs: c.handoffs, closed: c.closed }
}

export interface NexaChannelOptions { catalog_images_enabled: boolean; audio_reply_enabled: boolean; order_taking_enabled: boolean; can_manage: boolean }

// ---- Destaque Estratégico (migration 0050) -------------------------------------------------------------------------
export type NexaHighlightStage = 'development' | 'coming_soon'
export interface NexaHighlight { sidebar: boolean; dashboard: boolean; stage?: NexaHighlightStage; state?: string; accepting_new?: boolean }
export const HIGHLIGHT_STAGE_LABEL: Record<NexaHighlightStage, string> = { development: 'EM DESENVOLVIMENTO', coming_soon: 'EM BREVE' }

/** O que mostrar na loja. Nunca promete contratação: com vendas fechadas o convite é só para conhecer. */
export function highlightView(h: NexaHighlight | null | undefined) {
  if (!h || (!h.sidebar && !h.dashboard)) return null
  const stage = h.stage === 'coming_soon' ? 'coming_soon' : 'development'
  return {
    sidebar: h.sidebar, dashboard: h.dashboard, stage, badge: HIGHLIGHT_STAGE_LABEL[stage],
    cta: h.accepting_new ? 'Conhecer e contratar' : 'Conhecer o NEXA',
    note: h.accepting_new ? 'Contratação à parte do seu plano.' : 'Ainda sem contratação: avisamos quando abrir.',
  }
}
/** Chave para "dispensar" o banner por loja e por selo (um selo novo volta a aparecer). */
export const highlightDismissKey = (tenantId: string, stage: string) => `ordena.nexa.highlight.${tenantId}.${stage}`
