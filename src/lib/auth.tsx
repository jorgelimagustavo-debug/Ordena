import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { identifyUser, resetAnalytics } from './analytics'

export interface Membership {
  tenant_id: string; slug: string; name: string; tenant_status: string; is_test: boolean
  role_key: string; role_name: string; base_role: string; member_id: string
}
export interface UserContext {
  user_id: string | null
  platform_role: 'platform_owner' | 'platform_admin' | null
  memberships: Membership[]
}

interface AuthState {
  session: Session | null
  ctx: UserContext | null
  loading: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthCtx = createContext<AuthState>({ session: null, ctx: null, loading: true, refresh: async () => {}, signOut: async () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ctx, setCtx] = useState<UserContext | null>(null)
  const [loading, setLoading] = useState(true)

  const loadCtx = useCallback(async (s: Session | null) => {
    if (!s) { setCtx(null); return }
    const { data, error } = await supabase.rpc('get_my_context')
    const c = error ? { user_id: s.user.id, platform_role: null, memberships: [] } : (data as UserContext)
    setCtx(c)
    // análise de uso: só o id interno da conta, se é da plataforma e quantas lojas tem (nunca e-mail/telefone)
    identifyUser(s.user.id, { platform: !!c.platform_role, memberships: c.memberships.length })
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session); await loadCtx(data.session); setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      setSession(s)
      if (e === 'SIGNED_OUT') resetAnalytics() // sessão encerrada aqui ou em outra aba
      // evita chamadas ao Supabase dentro do callback síncrono
      setTimeout(() => { loadCtx(s) }, 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadCtx])

  const value: AuthState = {
    session, ctx, loading,
    refresh: () => loadCtx(session),
    signOut: async () => { await supabase.auth.signOut(); resetAnalytics(); setCtx(null) },
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
