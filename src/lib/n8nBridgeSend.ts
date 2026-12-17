// Envio do sinal da ponte n8n (carregado sob demanda por n8nBridge.ts, só com VITE_N8N_BRIDGE=on).
// O destino é SEMPRE a Edge Function do próprio Supabase do ORDENA; o endereço do n8n nunca passa pelo navegador.
import { supabase } from '@/lib/supabase'
import type { BridgeSignal } from '@/lib/n8nBridge'

export const SIGNAL_TIMEOUT_MS = 3000

/** Monta a requisição (função pura, testada): só o tipo e a referência vão no corpo. */
export function signalRequest(signal: BridgeSignal, o: { supabaseUrl: string; publishableKey: string; accessToken?: string | null }) {
  const body = signal.type === 'order.created' ? { type: signal.type, token: signal.token }
    : signal.type === 'order.status_changed' ? { type: signal.type, order_id: signal.order_id }
    : { type: signal.type, member_id: signal.member_id }
  return {
    url: `${o.supabaseUrl.replace(/\/+$/, '')}/functions/v1/n8n-bridge`,
    init: {
      method: 'POST', keepalive: true, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', apikey: o.publishableKey, Authorization: `Bearer ${o.accessToken || o.publishableKey}` },
    } satisfies RequestInit,
  }
}

export async function sendSignal(signal: BridgeSignal, doFetch: typeof fetch = fetch): Promise<void> {
  try {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
    const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined
    if (!supabaseUrl || !publishableKey) return
    const { data } = await supabase.auth.getSession()
    const { url, init } = signalRequest(signal, { supabaseUrl, publishableKey, accessToken: data.session?.access_token })
    await doFetch(url, { ...init, signal: AbortSignal.timeout(SIGNAL_TIMEOUT_MS) })
  } catch { /* silencioso: a ponte nunca interfere no app */ }
}
