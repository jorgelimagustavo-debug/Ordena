import { describe, expect, it } from 'vitest'
import { nexaActions, nexaHiddenForRole, nexaPendingTotal, nexaStateText, normalizePhone, usageMeter, validateOffer, NEXA_STATE,
  type NexaOverview, type NexaState } from './nexa'
import { nexaEventKey, nexaMinimal, nexaPaymentDecision, nexaReference, nexaStatus, parseNexaReference } from '../../supabase/functions/_shared/nexa'

const NOW = Date.parse('2027-03-10T12:00:00Z')
type Base = Pick<NexaOverview, 'state' | 'can_contract' | 'accepting_new' | 'pending_checkout' | 'rules' | 'subscription'>
const base = (state: NexaState, extra: Partial<NexaOverview> = {}): Base => ({
  state, can_contract: true, accepting_new: true, pending_checkout: null,
  rules: { grace_days: 5, suspend_after_days: 10, renewal_window_days: 7, overage_policy: 'block' as const },
  subscription: { id: 's', status: state, contracted_price: 99.9, current_period_start: '2027-03-01T00:00:00Z',
    current_period_end: '2027-04-01T00:00:00Z', grace_until: null, cancel_at_period_end: false, canceled_at: null,
    suspended_reason: null, last_payment_at: '2027-03-01T00:00:00Z', version: 1 },
  ...extra,
})

describe('NEXA: ações por estado (a tela só mostra; o banco decide)', () => {
  it('sem contratação: contratar só com vendas abertas e permissão', () => {
    expect(nexaActions(base('not_contracted', { subscription: null }), NOW).contract).toBe(true)
    expect(nexaActions(base('not_contracted', { subscription: null, accepting_new: false }), NOW)).toMatchObject({ contract: false, salesClosed: true })
    expect(nexaActions(base('not_contracted', { subscription: null, can_contract: false }), NOW).contract).toBe(false)
  })
  it('ativo: renovação só na janela antes do vencimento; cancelar disponível', () => {
    expect(nexaActions(base('active'), NOW)).toMatchObject({ renew: false, cancel: true, contract: false })
    expect(nexaActions(base('active'), Date.parse('2027-03-26T00:00:00Z')).renew).toBe(true)
  })
  it('carência, atraso e suspensão por falta de pagamento: pode regularizar', () => {
    for (const s of ['payment_pending', 'past_due', 'suspended'] as const) expect(nexaActions(base(s), NOW).renew).toBe(true)
  })
  it('suspenso pelo MASTER: nada de cobrança nem cancelamento pela loja', () => {
    const sub = { ...base('suspended').subscription!, suspended_reason: 'admin' as const }
    expect(nexaActions(base('suspended', { subscription: sub }), NOW)).toMatchObject({ renew: false, cancel: false, adminSuspended: true })
  })
  it('cancelamento agendado: só desfazer', () => {
    expect(nexaActions(base('cancel_scheduled'), NOW)).toMatchObject({ undoCancel: true, cancel: false, renew: false })
  })
  it('sem nexa.contract (gerente só com ver): nenhuma ação de cobrança', () => {
    const a = nexaActions(base('active', { can_contract: false }), Date.parse('2027-03-30T00:00:00Z'))
    expect([a.contract, a.renew, a.cancel, a.undoCancel, a.payPending]).toEqual([false, false, false, false, false])
  })
  it('todos os 8 estados têm rótulo e texto', () => {
    for (const s of Object.keys(NEXA_STATE) as NexaState[]) expect(nexaStateText(base(s), (v) => v.slice(0, 10)).length).toBeGreaterThan(10)
    expect(nexaStateText(base('cancel_scheduled'), (v) => v.slice(0, 10))).toContain('2027-04-01')
  })
})

describe('NEXA: consumo, telefone, papéis e formulário do MASTER', () => {
  it('medidor de franquia', () => {
    expect(usageMeter(150, 300)).toMatchObject({ pct: 50, over: false })
    expect(usageMeter(320, 300)).toMatchObject({ pct: 100, over: true })
    expect(usageMeter(5, null).pct).toBeNull()
  })
  it('telefone: assume Brasil sem DDI e recusa curto', () => {
    expect(normalizePhone('(41) 99999-8001')).toBe('+5541999998001')
    expect(normalizePhone('+55 41 99999-8001')).toBe('+5541999998001')
    expect(normalizePhone('123')).toBeNull()
  })
  it('Garçom, Cozinha e Entregador nunca veem o NEXA', () => {
    expect(['waiter', 'kitchen', 'courier'].every(nexaHiddenForRole)).toBe(true)
    expect(['owner', 'manager', 'attendant', 'custom'].some(nexaHiddenForRole)).toBe(false)
  })
  it('validação da nova versão', () => {
    expect(validateOffer('99,90', '300', '1000')).toEqual({ ok: true, price: 99.9, conv: 300, ai: 1000 })
    expect(validateOffer('99.999', '', '')).toMatchObject({ ok: false })
    expect(validateOffer('0', '', '')).toMatchObject({ ok: false })
    expect(validateOffer('119.9', '1.5', '')).toMatchObject({ ok: false })
    expect(validateOffer('119.9', '', '')).toEqual({ ok: true, price: 119.9, conv: null, ai: null })
  })
  it('pendente = cobranças pendentes + assinaturas em atraso', () => {
    expect(nexaPendingTotal({ pending_checkouts: 99.9, overdue_amount: 119.9 } as never)).toBe(219.8)
  })
})

describe('NEXA: regras puras do webhook próprio', () => {
  const id = '0f8f5c1e-2a3b-4c5d-8e9f-0123456789ab'
  it('referência externa com prefixo nexa: separa do plano principal', () => {
    expect(nexaReference(id)).toBe('nexa:' + id)
    expect(parseNexaReference('nexa:' + id.toUpperCase())).toBe(id)
    expect(parseNexaReference(id)).toBeNull()            // cobrança do plano principal
    expect(parseNexaReference('nexa:x')).toBeNull()
    expect(() => nexaReference('x')).toThrow()
  })
  it('status do Mercado Pago', () => {
    expect(nexaStatus('approved')).toBe('approved')
    expect(nexaStatus('charged_back')).toBe('refunded')
    expect(nexaStatus('in_process')).toBeNull()
  })
  it('chave de idempotência própria (não colide com payment:... do plano principal)', () => {
    expect(nexaEventKey(123, 'approved')).toBe('nexa:payment:123:approved')
  })
  it('decisão: nunca aplica fora do ambiente, moeda ou referência certos', () => {
    const p = { live_mode: false, currency_id: 'BRL', status: 'approved', external_reference: 'nexa:' + id }
    expect(nexaPaymentDecision(p, 'sandbox', false)).toEqual({ apply: true, checkoutId: id, status: 'approved' })
    expect(nexaPaymentDecision(p, 'production', false)).toMatchObject({ apply: false })          // pagamento de teste em produção
    expect(nexaPaymentDecision({ ...p, live_mode: true }, 'sandbox', false)).toMatchObject({ apply: false })
    expect(nexaPaymentDecision({ ...p, live_mode: true }, 'sandbox', true)).toMatchObject({ apply: true })
    expect(nexaPaymentDecision({ ...p, live_mode: true }, 'production', false)).toMatchObject({ apply: true })
    expect(nexaPaymentDecision({ ...p, currency_id: 'USD' }, 'sandbox', false)).toMatchObject({ apply: false, reason: 'moeda inesperada' })
    expect(nexaPaymentDecision({ ...p, status: 'pending' }, 'sandbox', false)).toMatchObject({ apply: false })
    expect(nexaPaymentDecision({ ...p, external_reference: id }, 'sandbox', false)).toMatchObject({ apply: false })
  })
  it('LGPD: guarda só o necessário', () => {
    const m = nexaMinimal({ id: 1, status: 'approved', payer: { email: 'x@y.z' }, external_reference: 'nexa:' + id, transaction_amount: 99.9 })
    expect(JSON.stringify(m)).not.toContain('@')
    expect(m).toMatchObject({ id: 1, status: 'approved', transaction_amount: 99.9 })
  })
})
