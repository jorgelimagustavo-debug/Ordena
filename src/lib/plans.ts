import { supabase } from './supabase'
import { cardPrice } from './pricing'

export interface PublicPlan {
  id: string; code: string; name: string; description: string | null; highlight: string | null; sort_order: number
  version: { id: string; price_monthly: number; price_yearly: number | null; yearly_discount_pct: number; trial_days: number; promo_discount_pct: number }
  entitlements: { feature_key: string; enabled: boolean; limit_value: number | null; config: Record<string, unknown> }[]
}

/** Planos públicos com a versão vigente (dados do banco, nunca fixos no código). */
export async function fetchPublicPlans(): Promise<PublicPlan[]> {
  const { data, error } = await supabase.from('plans')
    .select('id, code, name, description, highlight, sort_order, current_version_id, version:plan_versions!plans_current_version_fk(id, price_monthly, price_yearly, yearly_discount_pct, trial_days, promo_discount_pct, entitlements:plan_entitlements(feature_key, enabled, limit_value, config))')
    .eq('is_active', true).eq('is_public', true).order('sort_order')
  if (error) throw error
  type Row = Omit<PublicPlan, 'version' | 'entitlements'> & { version: (PublicPlan['version'] & { entitlements?: PublicPlan['entitlements'] }) | null }
  return ((data ?? []) as unknown as Row[]).filter((p): p is Row & { version: NonNullable<Row['version']> } => !!p.version).map((p) => ({
    ...p, entitlements: p.version.entitlements ?? [],
  }))
}

/** Preço anual final (com promoção), igual ao cobrado pelo banco. */
export function yearlyPrice(v: PublicPlan['version']): number {
  return cardPrice(v, 'yearly').final
}

/** Preço mensal final (com promoção), igual ao cobrado pelo banco. */
export function monthlyPrice(v: PublicPlan['version']): number {
  return cardPrice(v, 'monthly').final
}

/**
 * "X ilimitados/ilimitadas" com a concordância certa para o nome do recurso no plural, vindo do feature_catalog
 * (ex.: "Produtos ilimitados", "Categorias ilimitadas"). Plural terminado em "as" é tratado como feminino.
 */
export function unlimitedLabel(featureName: string): string {
  const n = featureName.trim()
  return `${n} ${/as$/i.test(n) ? 'ilimitadas' : 'ilimitados'}`
}
