// Programa de pontos (CONNECT CRM, recurso "crm": PRO e MASTER). Regras de tela; o banco (migration 0039) é quem decide.
import { money } from '@/lib/format'

export type RewardKind = 'fixed' | 'percent' | 'free_delivery' | 'gift'
export type EntryKind = 'earn' | 'reverse' | 'redeem' | 'refund' | 'adjust'

export interface LoyaltySettings { enabled: boolean; points_per_real: number; min_order_value: number; enabled_at: string | null; updated_at: string | null }
export interface Reward {
  id: string; name: string; description: string | null; cost_points: number; kind: RewardKind; value: number
  min_order_value: number; valid_days: number; is_active: boolean; sort_order: number
}
export interface LoyaltyOverview {
  settings: LoyaltySettings; rewards: Reward[]; customers_with_balance: number; now: string
  stats: { earned_month: number; redeemed_month: number; redemptions_month: number; outstanding: number }
}
export interface LedgerEntry {
  id: string; kind: EntryKind; points: number; created_at: string; note: string | null; reward_name: string | null
  order_id: string | null; order_number: number | null; coupon_id: string | null; coupon_code: string | null
  coupon_used: boolean | null; coupon_active: boolean | null; coupon_expires_at: string | null; refunded: boolean
}
export interface CustomerLoyalty { enabled: boolean; balance: number; entries: LedgerEntry[]; rewards: Reward[]; now: string }
export interface RedeemResult { entry_id: string; kind: RewardKind; reward_name: string; cost_points: number; coupon_code: string | null; expires_at: string | null; balance: number }

export const KIND_LABEL: Record<RewardKind, string> = {
  fixed: 'Desconto em R$', percent: 'Desconto em %', free_delivery: 'Entrega grátis', gift: 'Brinde no balcão',
}
export const ENTRY_LABEL: Record<EntryKind, { label: string; tone: string }> = {
  earn: { label: 'Pedido entregue', tone: 'green' }, reverse: { label: 'Estorno', tone: 'red' }, redeem: { label: 'Resgate', tone: 'orange' },
  refund: { label: 'Resgate desfeito', tone: 'blue' }, adjust: { label: 'Ajuste', tone: 'stone' },
}

const nf = new Intl.NumberFormat('pt-BR')
/** "1.250 pontos" / "1 ponto"; com sinal quando pedido ("+120", "−100"). */
export function fmtPoints(n: number, signed = false): string {
  const abs = nf.format(Math.abs(n))
  const unit = Math.abs(n) === 1 ? 'ponto' : 'pontos'
  if (!signed) return `${n < 0 ? '−' : ''}${abs} ${unit}`
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${abs}`
}

/** Mesma conta do banco (private.loyalty_points_for): parte inteira de (subtotal − desconto) × taxa, com pedido mínimo. */
export function pointsFor(subtotal: number, discount: number, rate: number, min: number): number {
  const base = Math.max((Number(subtotal) || 0) - (Number(discount) || 0), 0)
  if (base < (Number(min) || 0)) return 0
  // centavos inteiros para não errar por arredondamento binário (ex.: 10,10 × 3)
  return Math.floor(Math.round(base * 100) * Math.round((Number(rate) || 0) * 100) / 10000 + 1e-9)
}

/** Texto curto do prêmio: "R$ 10,00 de desconto", "15% de desconto", "Entrega grátis", "Brinde". */
export function rewardBenefit(r: Pick<Reward, 'kind' | 'value' | 'min_order_value'>): string {
  const base = r.kind === 'fixed' ? `${money(r.value)} de desconto` : r.kind === 'percent' ? `${String(r.value).replace('.', ',')}% de desconto`
    : r.kind === 'free_delivery' ? 'Entrega grátis' : 'Brinde no balcão'
  return r.kind !== 'gift' && r.min_order_value > 0 ? `${base} em pedidos a partir de ${money(r.min_order_value)}` : base
}

/** Regra em uma frase para o card: "Cada R$ 1 em pedido entregue rende 1,5 ponto (pedidos a partir de R$ 30,00)." */
export function ruleText(s: Pick<LoyaltySettings, 'points_per_real' | 'min_order_value'>): string {
  const rate = Number(s.points_per_real)
  const r = `${String(rate).replace('.', ',')} ${rate < 2 ? 'ponto' : 'pontos'}`
  return `Cada R$ 1 em pedido entregue rende ${r}${s.min_order_value > 0 ? ` (pedidos a partir de ${money(s.min_order_value)})` : ''}. A taxa de entrega não conta.`
}

export interface RewardForm { name: string; description: string; cost_points: string; kind: RewardKind; value: string; min_order_value: string; valid_days: string; is_active: boolean }
export const emptyReward = (): RewardForm => ({ name: '', description: '', cost_points: '100', kind: 'fixed', value: '10', min_order_value: '0', valid_days: '30', is_active: true })
export const toRewardForm = (r: Reward): RewardForm => ({ name: r.name, description: r.description ?? '', cost_points: String(r.cost_points), kind: r.kind,
  value: String(r.value), min_order_value: String(r.min_order_value), valid_days: String(r.valid_days), is_active: r.is_active })

const num = (s: string) => Number(String(s).replace(',', '.'))
/** Mesmas regras do banco (loyalty_save_reward); devolve o primeiro erro ou null. */
export function rewardError(f: RewardForm): string | null {
  const name = f.name.trim()
  if (name.length < 2 || name.length > 60) return 'Nome do prêmio: 2 a 60 caracteres'
  if (f.description.trim().length > 200) return 'Descrição: até 200 caracteres'
  const cost = num(f.cost_points)
  if (!Number.isInteger(cost) || cost < 1 || cost > 1_000_000) return 'Custo em pontos: número inteiro de 1 a 1.000.000'
  const v = num(f.value)
  if (f.kind === 'fixed' && !(v > 0 && v <= 100000)) return 'Informe o valor do desconto'
  if (f.kind === 'percent' && !(v >= 1 && v <= 100)) return 'Percentual: de 1 a 100'
  const min = num(f.min_order_value || '0')
  if (!(min >= 0 && min <= 100000)) return 'Pedido mínimo inválido'
  const days = num(f.valid_days)
  if (f.kind !== 'gift' && (!Number.isInteger(days) || days < 1 || days > 365)) return 'Validade do cupom: de 1 a 365 dias'
  return null
}
export const rewardPayload = (f: RewardForm) => ({
  p_name: f.name.trim(), p_description: f.description.trim() || null, p_cost_points: num(f.cost_points), p_kind: f.kind,
  p_value: f.kind === 'fixed' || f.kind === 'percent' ? num(f.value) : 0, p_min_order_value: f.kind === 'gift' ? 0 : num(f.min_order_value || '0'),
  p_valid_days: f.kind === 'gift' ? 30 : num(f.valid_days), p_is_active: f.is_active,
})

/** Regra da loja no formulário (texto) → valores válidos ou erro. */
export function settingsError(rate: string, min: string): string | null {
  const r = num(rate), m = num(min || '0')
  if (!(r > 0 && r <= 100) || Math.round(r * 100) !== r * 100) return 'Pontos por R$ 1: de 0,01 a 100'
  if (!(m >= 0 && m <= 100000)) return 'Pedido mínimo inválido'
  return null
}
export const parseNum = num

/** Situação do cupom de um resgate, para o extrato. */
export function redemptionState(e: LedgerEntry, now: Date): 'refunded' | 'gift' | 'used' | 'expired' | 'inactive' | 'available' | 'removed' {
  if (e.refunded) return 'refunded'
  if (!e.coupon_id) return e.note?.startsWith('Cupom') ? 'removed' : 'gift'
  if (e.coupon_used) return 'used'
  if (e.coupon_active === false) return 'inactive'
  if (e.coupon_expires_at && new Date(e.coupon_expires_at) < now) return 'expired'
  return 'available'
}

/** Mensagem para enviar o cupom ao cliente pelo WhatsApp. */
export function couponMessage(storeName: string, customerName: string, r: RedeemResult, link?: string): string {
  const first = customerName.trim().split(/\s+/)[0] ?? ''
  const exp = r.expires_at ? ` Vale até ${new Date(r.expires_at).toLocaleDateString('pt-BR')}.` : ''
  return `Olá, ${first}! Você trocou ${nf.format(r.cost_points)} pontos na ${storeName} por: ${r.reward_name}. Use o cupom ${r.coupon_code} no seu próximo pedido.${exp}${link ? ` ${link}` : ''}`
}
