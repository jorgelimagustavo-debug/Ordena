import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import type { Membership } from './auth'

export interface Entitlement {
  feature_key: string; kind: 'feature' | 'limit'; enabled: boolean; limit_value: number | null
  config: Record<string, unknown>; source: string; used: number
}
export interface FeatureInfo { key: string; kind: string; name: string; description: string | null; module: string; sort_order: number }

interface TenantState {
  tenant: Membership
  entitlements: Record<string, Entitlement>
  permissions: Set<string>
  catalog: Record<string, FeatureInfo>
  loading: boolean
  reload: () => Promise<void>
  /** O plano permite o recurso? (exibição; o banco aplica a regra) */
  hasFeature: (key: string) => boolean
  /** O funcionário possui a permissão? */
  hasPermission: (key: string) => boolean
  /** Plano E permissão */
  can: (permission: string, feature?: string | null) => boolean
  limit: (key: string) => { max: number | null; used: number; enabled: boolean }
}

const Ctx = createContext<TenantState | null>(null)


export function TenantProvider({ tenant, children }: { tenant: Membership; children: ReactNode }) {
  const [entitlements, setEnt] = useState<Record<string, Entitlement>>({})
  const [permissions, setPerms] = useState<Set<string>>(new Set())
  const [catalog, setCatalog] = useState<Record<string, FeatureInfo>>({})
  const [permFeature, setPermFeature] = useState<Record<string, string | null>>({})
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    const [e, p, c, pf] = await Promise.all([
      supabase.rpc('get_my_entitlements', { p_tenant: tenant.tenant_id }),
      supabase.rpc('get_my_permissions', { p_tenant: tenant.tenant_id }),
      supabase.from('feature_catalog').select('*').order('sort_order'),
      supabase.from('permissions').select('key, feature_key'),
    ])
    setEnt(Object.fromEntries(((e.data ?? []) as Entitlement[]).map((x) => [x.feature_key, x])))
    setPerms(new Set((p.data ?? []) as string[]))
    setCatalog(Object.fromEntries(((c.data ?? []) as FeatureInfo[]).map((x) => [x.key, x])))
    setPermFeature(Object.fromEntries(((pf.data ?? []) as { key: string; feature_key: string | null }[]).map((x) => [x.key, x.feature_key])))
    setLoading(false)
  }, [tenant.tenant_id])

  useEffect(() => { reload() }, [reload])

  const value = useMemo<TenantState>(() => {
    const hasFeature = (k: string) => Boolean(entitlements[k]?.enabled)
    const hasPermission = (k: string) => permissions.has(k)
    return {
      tenant, entitlements, permissions, catalog, loading, reload, hasFeature, hasPermission,
      can: (perm, feature) => {
        const f = feature === undefined ? permFeature[perm] : feature
        return hasPermission(perm) && (!f || hasFeature(f))
      },
      limit: (k) => {
        const e = entitlements[k]
        return { max: e?.enabled ? e.limit_value : 0, used: e?.used ?? 0, enabled: Boolean(e?.enabled) }
      },
    }
  }, [tenant, entitlements, permissions, catalog, loading, reload, permFeature])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTenant(): TenantState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTenant fora de TenantProvider')
  return v
}
