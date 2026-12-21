// Regras puras do billing do ORDENA NEXA (sem Deno nem rede), usadas pelas Edge Functions e testadas no vitest.
// O NEXA tem checkout e webhook próprios: a referência externa leva o prefixo "nexa:" para que um pagamento do NEXA
// nunca seja confundido com o do plano principal (e vice-versa), mesmo que as duas notificações cheguem à mesma conta.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const NEXA_REF_PREFIX = 'nexa:'

export function nexaReference(checkoutId: string): string {
  if (!UUID.test(checkoutId)) throw new Error('checkout_id inválido')
  return NEXA_REF_PREFIX + checkoutId.toLowerCase()
}

/** Id da cobrança do NEXA a partir da referência externa; null se não for do NEXA. */
export function parseNexaReference(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(NEXA_REF_PREFIX)) return null
  const id = ref.slice(NEXA_REF_PREFIX.length)
  return UUID.test(id) ? id.toLowerCase() : null
}

/** Status do Mercado Pago -> status aplicado pelo banco. Os demais (pending, in_process, authorized...) não mudam nada. */
const STATUS: Record<string, 'approved' | 'rejected' | 'cancelled' | 'refunded'> = {
  approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', refunded: 'refunded', charged_back: 'refunded',
}
export function nexaStatus(mpStatus: string | null | undefined) {
  return (mpStatus && STATUS[mpStatus]) || null
}

/** Chave de idempotência do evento do webhook (única em payment_webhook_events junto com o provedor). */
export function nexaEventKey(paymentId: string | number, mpStatus: string): string {
  return `nexa:payment:${paymentId}:${mpStatus}`
}

export interface NexaPaymentCheck { live_mode: boolean; currency_id: string; status: string; external_reference: string | null }

/**
 * Decide se um pagamento consultado na API pode ser aplicado. Nunca ativa nada sozinho: só diz se o banco deve ser
 * chamado. Em sandbox só valem pagamentos de teste; em produção, pagamento de teste nunca vale.
 */
export function nexaPaymentDecision(p: NexaPaymentCheck, env: 'sandbox' | 'production', sellerIsTestUser: boolean):
  { apply: true; checkoutId: string; status: 'approved' | 'rejected' | 'cancelled' | 'refunded' } | { apply: false; reason: string } {
  const checkoutId = parseNexaReference(p.external_reference)
  if (!checkoutId) return { apply: false, reason: 'não é cobrança do NEXA' }
  const testPayment = !p.live_mode || (env === 'sandbox' && sellerIsTestUser)
  if ((env === 'sandbox') !== testPayment) return { apply: false, reason: 'ambiente divergente (sandbox x produção)' }
  const status = nexaStatus(p.status)
  if (!status) return { apply: false, reason: `sem ação (status ${String(p.status).replace(/[^a-z_]/gi, '').slice(0, 30)})` }
  if (p.currency_id !== 'BRL') return { apply: false, reason: 'moeda inesperada' }
  return { apply: true, checkoutId, status }
}

/** LGPD: só o necessário para conciliar (sem nome, e-mail, documento ou IP do pagador). */
export function nexaMinimal(p: Record<string, unknown>) {
  const pick = (k: string) => (p[k] ?? null)
  return { id: pick('id'), status: pick('status'), status_detail: pick('status_detail'), external_reference: pick('external_reference'),
    transaction_amount: pick('transaction_amount'), currency_id: pick('currency_id'), live_mode: pick('live_mode'),
    date_approved: pick('date_approved'), payment_method_id: pick('payment_method_id'), payment_type_id: pick('payment_type_id') }
}
