// Substitui src/lib/tenant.tsx SÓ no Storybook. Mesma interface (useTenant/TenantProvider), mas o estado vem de
// cenários de exemplo (plano, permissões e limites), escolhidos pela história. Nada é buscado no Supabase.
import { createContext, useContext, useMemo, type ReactNode } from 'react'

export interface Entitlement {
  feature_key: string; kind: 'feature' | 'limit'; enabled: boolean; limit_value: number | null
  config: Record<string, unknown>; source: string; used: number
}
export interface FeatureInfo { key: string; kind: string; name: string; description: string | null; module: string; sort_order: number }
export interface Membership {
  tenant_id: string; slug: string; name: string; tenant_status: string; is_test: boolean
  role_key: string; role_name: string; base_role: string; member_id: string
}

export interface TenantState {
  tenant: Membership
  entitlements: Record<string, Entitlement>
  permissions: Set<string>
  catalog: Record<string, FeatureInfo>
  loading: boolean
  reload: () => Promise<void>
  hasFeature: (key: string) => boolean
  hasPermission: (key: string) => boolean
  can: (permission: string, feature?: string | null) => boolean
  limit: (key: string) => { max: number | null; used: number; enabled: boolean }
}

/** Cenário de exemplo: o que o plano libera, as permissões do perfil e o uso dos limites. */
export interface TenantScenario {
  features?: Record<string, boolean>
  limits?: Record<string, { max: number | null; used: number; enabled?: boolean }>
  permissions?: string[]
  /** origem do direito (ex.: "no_valid_subscription" para assinatura vencida) */
  source?: string
  loading?: boolean
}

// Catálogo de exemplo, com nomes e descrições no padrão do catálogo real (feature_catalog).
export const exampleCatalog: Record<string, FeatureInfo> = {
  crm: { key: 'crm', kind: 'feature', name: 'CRM e segmentos', description: 'Segmente clientes e registre interações (com LGPD).', module: 'clientes', sort_order: 10 },
  reports_advanced: { key: 'reports_advanced', kind: 'feature', name: 'Relatórios avançados', description: 'Relatórios por período, produto e canal.', module: 'financeiro', sort_order: 20 },
  delivery_batches: { key: 'delivery_batches', kind: 'feature', name: 'Despacho em lote', description: 'Agrupe pedidos prontos numa saída com um entregador.', module: 'entregas', sort_order: 30 },
  products_max: { key: 'products_max', kind: 'limit', name: 'Produtos', description: 'Quantidade de produtos no cardápio.', module: 'cardapio', sort_order: 40 },
  staff_max: { key: 'staff_max', kind: 'limit', name: 'Funcionários', description: 'Pessoas da equipe com acesso.', module: 'equipe', sort_order: 50 },
}

export const exampleTenant: Membership = {
  tenant_id: '00000000-0000-4000-8000-000000000001', slug: 'loja-exemplo', name: 'Loja Exemplo', tenant_status: 'active',
  is_test: true, role_key: 'owner', role_name: 'Proprietário', base_role: 'owner', member_id: '00000000-0000-4000-8000-000000000002',
}

const Ctx = createContext<TenantState | null>(null)

export function buildTenant(s: TenantScenario = {}): TenantState {
  const source = s.source ?? 'plan'
  const entitlements: Record<string, Entitlement> = {}
  for (const [k, on] of Object.entries(s.features ?? {})) entitlements[k] = { feature_key: k, kind: 'feature', enabled: on, limit_value: null, config: {}, source, used: 0 }
  for (const [k, l] of Object.entries(s.limits ?? {})) entitlements[k] = { feature_key: k, kind: 'limit', enabled: l.enabled ?? true, limit_value: l.max, config: {}, source, used: l.used }
  const permissions = new Set(s.permissions ?? ['subscription.view'])
  const hasFeature = (k: string) => Boolean(entitlements[k]?.enabled)
  const hasPermission = (k: string) => permissions.has(k)
  return {
    tenant: exampleTenant, entitlements, permissions, catalog: exampleCatalog, loading: s.loading ?? false,
    reload: async () => {}, hasFeature, hasPermission,
    can: (perm, feature) => hasPermission(perm) && (!feature || hasFeature(feature)),
    limit: (k) => { const e = entitlements[k]; return { max: e?.enabled ? e.limit_value : 0, used: e?.used ?? 0, enabled: Boolean(e?.enabled) } },
  }
}

/** Mesmo nome do provedor real; nas histórias recebe um cenário em vez de buscar no banco. */
export function TenantProvider({ scenario, children }: { tenant?: Membership; scenario?: TenantScenario; children: ReactNode }) {
  const value = useMemo(() => buildTenant(scenario), [scenario])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTenant(): TenantState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTenant fora de TenantProvider (no Storybook, use o decorador withTenant)')
  return v
}
