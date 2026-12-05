// Cliente mínimo da API do Mercado Pago. Ambiente controlado por MP_ENV (sandbox | production).
import { env } from './http.ts'

const API = 'https://api.mercadopago.com'
export const mpEnv = () => (Deno.env.get('MP_ENV') ?? 'sandbox') as 'sandbox' | 'production'

export async function mp<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = env('MP_ACCESS_TOKEN')
  if (mpEnv() === 'sandbox' && !token.startsWith('TEST-') && !Deno.env.get('MP_ALLOW_NON_TEST_TOKEN')) {
    // Contas de teste novas podem usar tokens APP_USR-; libere explicitamente com MP_ALLOW_NON_TEST_TOKEN=1.
    throw new Error('MP_ENV=sandbox exige um access token de teste (TEST-...)')
  }
  const r = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${text.slice(0, 500)}`)
  return JSON.parse(text) as T
}

/** Valida o cabeçalho x-signature (HMAC-SHA256) conforme a documentação de webhooks do Mercado Pago. */
export async function verifySignature(req: Request, dataId: string): Promise<boolean> {
  const secret = env('MP_WEBHOOK_SECRET')
  const header = req.headers.get('x-signature') ?? ''
  const requestId = req.headers.get('x-request-id') ?? ''
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2) as [string, string]))
  const ts = parts['ts']; const v1 = parts['v1']
  if (!ts || !v1) return false
  const age = Math.abs(Date.now() / 1000 - Number(ts.length > 10 ? Number(ts) / 1000 : ts))
  if (!Number.isFinite(age) || age > 60 * 60 * 24) return false
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId
  let manifest = `id:${id};`
  if (requestId) manifest += `request-id:${requestId};`
  manifest += `ts:${ts};`
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest)))
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hex.length !== v1.length) return false
  let diff = 0
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ v1.charCodeAt(i)
  return diff === 0
}
