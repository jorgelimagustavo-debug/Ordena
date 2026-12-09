// Assistente de criação de loja (etapa 5 do redesign): etapas, progresso e pendências.
// O progresso fica em tenant_settings.onboarding ({ v, step, done[], completed_at? }); a regra de
// publicação (pendências) é do servidor: storefront_readiness / publish_storefront.

export const WIZARD_STEPS = [
  { n: 1, key: 'basics', title: 'Sua loja', hint: 'Nome, tipo e WhatsApp' },
  { n: 2, key: 'brand', title: 'Identidade visual', hint: 'Logo, capa, cor e descrição' },
  { n: 3, key: 'hours', title: 'Endereço e horários', hint: 'Onde fica e quando abre' },
  { n: 4, key: 'orders', title: 'Entrega e pagamento', hint: 'Entrega, retirada, taxas e formas de pagamento' },
  { n: 5, key: 'menu', title: 'Cardápio', hint: 'Seus produtos' },
  { n: 6, key: 'review', title: 'Revisão e publicação', hint: 'Confira e coloque no ar' },
] as const
export type StepKey = (typeof WIZARD_STEPS)[number]['key']
export const TOTAL_STEPS = WIZARD_STEPS.length

export interface Onboarding { v?: number; step?: number; done?: string[]; completed_at?: string }

/** Etapa em que o dono deve continuar (2 a 6); loja sem progresso salvo começa na 2. */
export function currentStep(o: Onboarding | null | undefined): number {
  const s = Number(o?.step)
  return Number.isInteger(s) && s >= 2 && s <= TOTAL_STEPS ? s : 2
}

/** Marca uma etapa como concluída e avança (sem duplicar e sem voltar o ponteiro). */
export function completeStep(o: Onboarding | null | undefined, key: StepKey): Onboarding {
  const base: Onboarding = { v: 1, ...(o ?? {}) }
  const done = Array.from(new Set([...(base.done ?? []), key]))
  const idx = WIZARD_STEPS.findIndex((s) => s.key === key)
  const next = Math.min(TOTAL_STEPS, idx + 2)
  return { ...base, done, step: Math.max(currentStep(base), next) }
}

/** Só move o ponteiro (voltar/ir para uma etapa) sem marcar nada como concluído. */
export function goToStep(o: Onboarding | null | undefined, step: number): Onboarding {
  return { v: 1, ...(o ?? {}), step: Math.min(TOTAL_STEPS, Math.max(2, Math.trunc(step))) }
}

export const MISSING_LABELS: Record<string, { label: string; step: number }> = {
  menu: { label: 'Cadastre pelo menos um produto ativo (ou combo)', step: 5 },
  fulfillment: { label: 'Escolha entrega, retirada ou as duas', step: 4 },
  payment: { label: 'Marque ao menos uma forma de pagamento', step: 4 },
}
export const missingLabel = (code: string) => MISSING_LABELS[code] ?? { label: code, step: 6 }

/** Recomendações (não bloqueiam a publicação), só a partir de dados reais da loja. */
export function recommendations(s: {
  logo_path?: string | null; cover_path?: string | null; description?: string | null
  address_line?: string | null; opening_hours?: Record<string, unknown[]> | null; accepts_delivery?: boolean
}, zones: number): { label: string; step: number }[] {
  const out: { label: string; step: number }[] = []
  if (!s.logo_path) out.push({ label: 'Envie o logo da loja', step: 2 })
  if (!s.cover_path) out.push({ label: 'Envie uma foto de capa', step: 2 })
  if (!s.description?.trim()) out.push({ label: 'Escreva uma descrição curta', step: 2 })
  if (!s.address_line?.trim()) out.push({ label: 'Informe o endereço', step: 3 })
  if (!Object.values(s.opening_hours ?? {}).some((d) => Array.isArray(d) && d.length > 0)) out.push({ label: 'Defina os horários (sem horários a loja fica sempre aberta)', step: 3 })
  if (s.accepts_delivery && zones === 0) out.push({ label: 'Opcional: cadastre regiões de entrega com taxas diferentes em Configurações', step: 4 })
  return out
}
