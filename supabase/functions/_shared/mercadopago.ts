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

/** Conta dona do token (cache por token e por instância). Usada só para saber se é usuário de teste — nada é gravado. */
const accounts = new Map<string, Promise<{ id: number | null; test: boolean }>>()
export function mpAccount() {
  const token = env('MP_ACCESS_TOKEN')
  let a = accounts.get(token)
  if (!a) {
    a = mp<{ id?: number; tags?: string[] }>('/users/me')
      .then((u) => ({ id: u.id ?? null, test: Array.isArray(u.tags) && u.tags.includes('test_user') }))
      .catch((e) => { accounts.delete(token); throw e })
    accounts.set(token, a)
  }
  return a
}

/**
 * Link de pagamento para o ambiente configurado.
 * - Token TEST- (credenciais de teste antigas): sandbox_init_point.
 * - MP_ENV=sandbox com token APP_USR-: só é aceito se o Mercado Pago confirmar que a conta é USUÁRIO DE TESTE;
 *   nesse caso o link certo é o init_point (o sandbox_init_point falha com "Ops, ocorreu um erro").
 * - MP_ENV=production: init_point.
 */
export async function checkoutLink(pref: { init_point: string; sandbox_init_point: string }): Promise<string> {
  if (mpEnv() === 'production') return pref.init_point
  if (env('MP_ACCESS_TOKEN').startsWith('TEST-')) return pref.sandbox_init_point
  return pref.init_point
}

/** Em sandbox com token APP_USR-, exige conta de teste antes de criar qualquer cobrança. */
export async function assertSandboxAccount(): Promise<void> {
  if (mpEnv() !== 'sandbox' || env('MP_ACCESS_TOKEN').startsWith('TEST-')) return
  if (!(await mpAccount()).test) throw new Error('MP_ENV=sandbox com token de conta real: use as credenciais de um usuário de teste vendedor')
}

/**
 * Valida o cabeçalho x-signature (HMAC-SHA256) conforme a documentação de webhooks do Mercado Pago.
 * Devolve null se válido, ou o motivo da recusa (sem segredo nem dados pessoais) para diagnóstico.
 */
export async function signatureProblem(req: Request, dataId: string): Promise<string | null> {
  const raw = env('MP_WEBHOOK_SECRET')
  const secret = raw.trim() // espaços/quebras de linha colados junto com o segredo no painel
  const header = req.headers.get('x-signature') ?? ''
  const requestId = req.headers.get('x-request-id') ?? ''
  if (!header) return 'sem cabeçalho x-signature'
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2) as [string, string]))
  const ts = parts['ts']; const v1 = parts['v1']
  if (!ts || !v1) return 'x-signature sem ts ou v1'
  const age = Math.abs(Date.now() / 1000 - Number(ts.length > 10 ? Number(ts) / 1000 : ts))
  if (!Number.isFinite(age) || age > 60 * 60 * 24) return `ts fora da janela (${ts.length} dígitos)`
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId
  let manifest = `id:${id};`
  if (requestId) manifest += `request-id:${requestId};`
  manifest += `ts:${ts};`
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest)))
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hex.length !== v1.length) return `v1 com tamanho inesperado (${v1.length})`
  let diff = 0
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ v1.charCodeAt(i)
  if (diff === 0) return null
  // Diagnóstico só do FORMATO do segredo (nunca o valor): tamanho, se é hexadecimal e se havia espaços nas pontas.
  const shape = `${secret.length} caracteres, ${/^[a-f0-9]+$/i.test(secret) ? 'hexadecimal' : 'não hexadecimal'}${raw !== secret ? ', tinha espaços/quebras nas pontas' : ''}`
  return `HMAC divergente (request-id ${requestId ? 'presente' : 'ausente'}; segredo: ${shape}; confira se MP_WEBHOOK_SECRET é a assinatura secreta da aplicação do vendedor)`
}

export async function verifySignature(req: Request, dataId: string): Promise<boolean> {
  return (await signatureProblem(req, dataId)) === null
}
