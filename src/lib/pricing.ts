// Preços de planos na tela. O valor COBRADO vem sempre do servidor (quote_plan_change / request_plan_change);
// aqui só se monta a exibição. A fórmula de cardPrice espelha private.version_price/price_breakdown para os
// cartões do comparativo, e o teste garante que ela aplica a promoção como o banco.
import { money } from './format'

export type Cycle = 'monthly' | 'yearly'

export interface PlanVersionPrice {
  price_monthly: number; price_yearly: number | null; yearly_discount_pct: number; promo_discount_pct: number
}

export interface Breakdown {
  cycle: Cycle; list_price: number; yearly_discount: number; yearly_discount_pct: number
  promo_discount: number; promo_discount_pct: number; final_price: number; monthly_equivalent: number
}

export interface PlanChanges {
  gained: { key: string; name: string }[]
  lost: { key: string; name: string }[]
  limits: { key: string; name: string; from: number | null; to: number | null; used: number }[]
}

export type QuoteKind = 'new' | 'reactivation' | 'trial_change' | 'trial_conversion' | 'renewal' | 'same' | 'upgrade'
  | 'cycle_change' | 'downgrade'

export interface Quote {
  kind: QuoteKind; amount: number; credit: number; price: number; billing_cycle: Cycle
  breakdown: Breakdown; credit_leftover: number; bonus_days: number
  effective_at: string | null; next_charge: { amount: number | null; at: string | null }
  current_status: string | null; trial_ends_at: string | null; changes: PlanChanges
}

export const KIND_LABEL: Record<string, string> = {
  new: 'Contratação', reactivation: 'Reativação', upgrade: 'Upgrade', downgrade: 'Downgrade',
  cycle_change: 'Mudança de periodicidade', trial_change: 'Troca durante o teste', trial_conversion: 'Assinatura',
  renewal: 'Renovação', same: 'Plano atual',
}

/** Tipos que geram cobrança agora (ou aprovação automática por crédito). */
export const PAYING_KINDS: QuoteKind[] = ['new', 'reactivation', 'trial_conversion', 'renewal', 'upgrade']

const round2 = (n: number) => Math.round(n * 100) / 100

/** Preço exibido nos cartões: mesma fórmula do banco (anual gravado ou 12× com desconto; promoção por cima). */
export function cardPrice(v: PlanVersionPrice, cycle: Cycle) {
  const monthly = Number(v.price_monthly)
  const list = cycle === 'yearly' ? round2(monthly * 12) : monthly
  const base = cycle === 'yearly'
    ? (v.price_yearly != null ? Number(v.price_yearly) : round2(monthly * 12 * (1 - Number(v.yearly_discount_pct) / 100)))
    : monthly
  const final = round2(base * (1 - Number(v.promo_discount_pct) / 100))
  const saving = round2(Math.max(0, list - final))
  return {
    list, final, saving,
    savingPct: list > 0 ? Math.round((saving / list) * 1000) / 10 : 0,
    monthlyEquivalent: cycle === 'yearly' ? round2(final / 12) : final,
  }
}

export interface Line { label: string; value: string; tone?: 'discount' | 'total' | 'muted' }

/** Linhas da revisão: valor original → descontos → crédito → total agora. */
export function breakdownLines(q: Quote): Line[] {
  const b = q.breakdown
  const lines: Line[] = []
  const cycleTxt = b.cycle === 'yearly' ? `12 × ${money(b.list_price / 12)}` : 'mensal'
  lines.push({ label: `Valor original (${cycleTxt})`, value: money(b.list_price) })
  if (b.yearly_discount > 0) lines.push({ label: `Desconto anual (${fmtPct(b.yearly_discount_pct)})`, value: `− ${money(b.yearly_discount)}`, tone: 'discount' })
  if (b.promo_discount > 0) lines.push({ label: `Desconto promocional (${fmtPct(b.promo_discount_pct)})`, value: `− ${money(b.promo_discount)}`, tone: 'discount' })
  if (b.yearly_discount > 0 || b.promo_discount > 0) lines.push({ label: 'Preço do plano', value: money(b.final_price) })
  if (q.credit > 0) {
    const used = Math.min(q.credit, b.final_price)
    lines.push({ label: 'Crédito do período não usado', value: `− ${money(used)}`, tone: 'discount' })
  }
  if (q.bonus_days > 0) lines.push({ label: `Sobra do crédito (${money(q.credit_leftover)})`, value: `+ ${q.bonus_days} dias`, tone: 'discount' })
  if (q.kind === 'renewal' && Number(q.amount) !== Number(b.final_price) && q.credit === 0) {
    lines.push({ label: 'Preço contratado mantido na renovação', value: money(q.amount), tone: 'muted' })
  }
  lines.push({ label: PAYING_KINDS.includes(q.kind) ? 'Total a pagar agora' : 'A pagar agora', value: money(q.amount), tone: 'total' })
  return lines
}

export function fmtPct(n: number): string {
  return `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
}

export function limitText(v: number | null): string {
  return v === null ? 'ilimitado' : String(v)
}

/** Limites que ficariam abaixo do uso atual (downgrade): dados preservados, novos cadastros bloqueados. */
export function overLimits(q: Quote) {
  return q.changes.limits.filter((l) => l.to !== null && l.used > l.to)
}

export function daysUntil(iso: string | null | undefined, now = Date.now()): number {
  if (!iso) return 0
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86400e3))
}

/** Erro "quote_changed" (P0409): devolve a cotação nova enviada pelo servidor. */
export function quoteChanged(err: unknown): Quote | null {
  const e = (err ?? {}) as { code?: string; details?: string | null }
  if (e.code !== 'P0409' || !e.details) return null
  try {
    const d = JSON.parse(e.details) as { code?: string; quote?: Quote }
    return d.code === 'quote_changed' && d.quote ? d.quote : null
  } catch { return null }
}

/** Plano público mais barato que tem o recurso (para o atalho vindo de um recurso bloqueado). */
export function cheapestWith<T extends { version: { price_monthly: number }; entitlements: { feature_key: string; enabled: boolean }[] }>(
  plans: T[], feature: string): T | undefined {
  return [...plans].filter((p) => p.entitlements.some((e) => e.feature_key === feature && e.enabled))
    .sort((a, b) => Number(a.version.price_monthly) - Number(b.version.price_monthly))[0]
}
