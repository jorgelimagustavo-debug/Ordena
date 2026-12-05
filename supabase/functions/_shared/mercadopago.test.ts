import { verifySignature } from './mercadopago.ts'

async function sign(secret: string, manifest: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest)))).map((b) => b.toString(16).padStart(2, '0')).join('')
}
function assert(c: boolean, m: string) { if (!c) throw new Error(m) }

Deno.test('assinatura do webhook', async () => {
  Deno.env.set('MP_WEBHOOK_SECRET', 'segredo-de-teste')
  const ts = String(Math.floor(Date.now() / 1000))
  const v1 = await sign('segredo-de-teste', `id:123456;request-id:req-1;ts:${ts};`)
  const mk = (sig: string, rid = 'req-1') => new Request('https://x/', { method: 'POST', headers: { 'x-signature': sig, 'x-request-id': rid } })
  assert(await verifySignature(mk(`ts=${ts},v1=${v1}`), '123456'), 'válida deve passar')
  assert(!(await verifySignature(mk(`ts=${ts},v1=${v1}`), '999')), 'outro id deve falhar')
  assert(!(await verifySignature(mk(`ts=${ts},v1=${v1}`, 'req-2'), '123456')), 'outro request-id deve falhar')
  assert(!(await verifySignature(mk(`ts=${ts},v1=${'0'.repeat(64)}`), '123456')), 'hash errado deve falhar')
  const old = String(Math.floor(Date.now() / 1000) - 3 * 86400)
  assert(!(await verifySignature(mk(`ts=${old},v1=${await sign('segredo-de-teste', `id:123456;request-id:req-1;ts:${old};`)}`), '123456')), 'antigo deve falhar')
  assert(!(await verifySignature(mk(''), '123456')), 'sem cabeçalho deve falhar')
})
