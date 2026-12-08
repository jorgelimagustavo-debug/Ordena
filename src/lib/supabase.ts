import { createClient } from '@supabase/supabase-js'
import { captureAuthRedirect } from './authFlow'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined

export const supabaseConfigured = Boolean(url && key)

// Apenas chave pública no frontend. Toda autorização é aplicada no banco (RLS/RPC).
// Guarda e limpa da URL um eventual erro vindo de link de e-mail (ex.: link expirado) antes de o cliente processá-la.
captureAuthRedirect()

export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'public-anon-key-missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

export function publicAssetUrl(path?: string | null): string | null {
  if (!path) return null
  if (/^https?:\/\//.test(path)) return path
  return supabase.storage.from('tenant-public').getPublicUrl(path).data.publicUrl
}
