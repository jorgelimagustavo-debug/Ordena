// Dados do CONNECT CRM compartilhados entre as seções: uma leitura de crm_dataset (RLS + recurso crm +
// permissões), classificação feita no navegador com os critérios da loja (lib/crm.ts).
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { todayIn } from '@/lib/shiftReport'
import { classifyAll, parseSettings, type CrmCustomer, type CrmCustomerRow, type CrmSettings } from '@/lib/crm'

interface Dataset { now: string; timezone: string | null; store_name: string; settings: Record<string, unknown> | null; total: number; customers: CrmCustomerRow[] }
export interface Crm {
  customers: CrmCustomer[]; byId: Map<string, CrmCustomer>; settings: CrmSettings; settingsSaved: boolean; highTicket: number | null
  total: number; truncated: boolean; tz: string; today: string; now: number; storeName: string; storeLink: string
  reload: () => Promise<void>; stale: string | null
}
const Ctx = createContext<Crm | null>(null)
export const useCrm = () => { const c = useContext(Ctx); if (!c) throw new Error('useCrm fora do CONNECT CRM'); return c }

export function CrmProvider({ children, fallback }: { children: ReactNode; fallback: (s: { loading: boolean; error: string | null; reload: () => Promise<void> }) => ReactNode }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const q = useData<Dataset>(() => supabase.rpc('crm_dataset', { p_tenant: tid }), [tid])
  const value = useMemo<Crm | null>(() => {
    if (!q.data) return null
    const tz = q.data.timezone || 'America/Sao_Paulo'
    const now = Date.parse(q.data.now) || 0
    const settings = parseSettings(q.data.settings as never)
    const { customers, highTicket } = classifyAll(q.data.customers, settings, now)
    return {
      customers, byId: new Map(customers.map((c) => [c.id, c])), settings, settingsSaved: !!q.data.settings, highTicket,
      total: q.data.total, truncated: q.data.total > q.data.customers.length, tz, today: todayIn(tz, now), now,
      storeName: q.data.store_name, storeLink: `${window.location.origin}/${t.tenant.slug}`, reload: q.reload, stale: q.error,
    }
  }, [q.data, q.error, q.reload, t.tenant.slug])
  if (!value) return <>{fallback({ loading: q.loading, error: q.error, reload: q.reload })}</>
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
