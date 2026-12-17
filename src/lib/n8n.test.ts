import { afterEach, describe, expect, it, vi } from 'vitest'
import { BRIDGE_VERSION, bridgeConfig, buildEvent, deliver, isTestTenant, signBody, verifyBody, type BridgeConfig } from '../../supabase/functions/_shared/n8n'
import { bridgeAllowed, signalBridge } from './n8nBridge'
import { sendSignal, signalRequest } from './n8nBridgeSend'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))

const T = { id: '11111111-1111-4111-8111-111111111111', slug: 'pizzaria-boa' }
const O = '22222222-2222-4222-8222-222222222222'
const M = '33333333-3333-4333-8333-333333333333'
const SECRET = 's'.repeat(40)
const NOW = new Date('2026-12-17T12:00:00Z')
const keysDeep = (o: unknown, p = ''): string[] => o && typeof o === 'object' && !Array.isArray(o)
  ? Object.entries(o).flatMap(([k, v]) => [`${p}${k}`, ...keysDeep(v, `${p}${k}.`)]).sort() : []

// o que NUNCA pode sair, mesmo que chegue na entrada
const LEAKS = { customer_name: 'Ana', customer_phone: '41999990000', email: 'a@b.c', address: { street: 'Rua X' }, total: 99.9,
  notes: 'sem cebola', public_token: O, token: O, access_token: 'eyJ.x.y', password: 'x', invite_link: 'https://app/#access_token=abc' }

describe('buildEvent: lista fechada de campos', () => {
  it('order.created só com loja, id, tipo de entrega, pagamento, contagem de itens e data', () => {
    const e = buildEvent('order.created', { ...LEAKS, tenant: { ...T, is_test: false, name: 'Pizzaria' },
      order: { ...LEAKS, id: O, fulfillment: 'delivery', payment_method: 'pix', items_count: 3, created_at: '2026-12-17T11:59:00Z' } }, NOW)
    expect(keysDeep(e)).toEqual(['data', 'data.order', 'data.order.created_at', 'data.order.fulfillment', 'data.order.id', 'data.order.items_count',
      'data.order.payment_method', 'data.tenant', 'data.tenant.id', 'data.tenant.slug', 'id', 'occurred_at', 'type', 'version'])
    expect(e).toMatchObject({ id: `order.created:${O}`, type: 'order.created', version: BRIDGE_VERSION, occurred_at: NOW.toISOString(),
      data: { tenant: T, order: { id: O, fulfillment: 'delivery', payment_method: 'pix', items_count: 3, created_at: '2026-12-17T11:59:00.000Z' } } })
    const text = JSON.stringify(e)
    for (const v of ['Ana', '41999990000', 'a@b.c', 'Rua X', '99.9', 'cebola', 'access_token', 'eyJ', 'password']) expect(text).not.toContain(v)
  })

  it('order.status_changed só com loja, id do pedido, de, para e data; id único por transição', () => {
    const e = buildEvent('order.status_changed', { ...LEAKS, tenant: T, order: { id: O, total: 10 }, from: 'pending', to: 'confirmed',
      changed_at: '2026-12-17T11:59:30Z', history_id: 42, changed_by: M }, NOW)
    expect(keysDeep(e.data)).toEqual(['changed_at', 'from', 'order', 'order.id', 'tenant', 'tenant.id', 'tenant.slug', 'to'])
    expect(e.id).toBe(`order.status_changed:${O}:42`)
    expect(JSON.stringify(e)).not.toContain(M)
  })

  it('staff.access_created só com loja, papel, tipo de acesso e data: sem pessoa, e-mail, senha ou link', () => {
    const e = buildEvent('staff.access_created', { ...LEAKS, tenant: T, role: 'kitchen', kind: 'invite', created_at: '2026-12-17T11:58:00Z',
      member_id: M, user_id: O, display_name: 'Bia' }, NOW)
    expect(keysDeep(e.data)).toEqual(['created_at', 'kind', 'role', 'tenant', 'tenant.id', 'tenant.slug'])
    expect(e.id).toBe(`staff.access_created:${M}`)
    const text = JSON.stringify(e.data)
    for (const v of ['Bia', 'a@b.c', '#access_token', 'eyJ', O, M]) expect(text).not.toContain(v)
  })

  it('recusa valores fora do contrato', () => {
    const ok = { tenant: T, order: { id: O, fulfillment: 'pickup', payment_method: 'cash', items_count: 1, created_at: NOW.toISOString() } }
    expect(() => buildEvent('order.created', { ...ok, tenant: { id: 'x', slug: T.slug } })).toThrow()
    expect(() => buildEvent('order.created', { ...ok, order: { ...ok.order, fulfillment: 'drone' } })).toThrow()
    expect(() => buildEvent('order.created', { ...ok, order: { ...ok.order, payment_method: 'Cartão <script>' } })).toThrow()
    expect(() => buildEvent('order.created', { ...ok, order: { ...ok.order, items_count: -1 } })).toThrow()
    expect(() => buildEvent('order.created', { ...ok, order: { ...ok.order, created_at: 'ontem' } })).toThrow()
    expect(() => buildEvent('order.status_changed', { tenant: T, order: { id: O }, from: 'ready', to: 'ready', changed_at: NOW, history_id: 1 })).toThrow()
    expect(() => buildEvent('order.status_changed', { tenant: T, order: { id: O }, from: 'ready', to: 'teleported', changed_at: NOW, history_id: 1 })).toThrow()
    expect(() => buildEvent('staff.access_created', { tenant: T, role: 'admin', kind: 'invite', created_at: NOW, member_id: M })).toThrow()
    expect(() => buildEvent('nope' as 'order.created', ok)).toThrow()
  })
})

describe('lojas de teste', () => {
  it('is_test e slugs qa-/teste- ficam de fora', () => {
    expect(isTestTenant({ is_test: true, slug: 'pizzaria' })).toBe(true)
    expect(isTestTenant({ is_test: false, slug: 'qa-dsh-op7' })).toBe(true)
    expect(isTestTenant({ is_test: false, slug: 'teste-basic-d2b941' })).toBe(true)
    expect(isTestTenant({ is_test: false, slug: 'morge' })).toBe(false)
  })
})

describe('bridgeConfig: desligada por padrão', () => {
  const cfg = (env: Record<string, string>) => bridgeConfig((k) => env[k])
  it('sem URL, sem segredo, segredo curto, http público ou URL com senha: desligada', () => {
    expect(cfg({}).enabled).toBe(false)
    expect(cfg({ N8N_WEBHOOK_URL: 'https://n8n.exemplo.com/webhook/x' }).enabled).toBe(false)
    expect(cfg({ N8N_WEBHOOK_URL: 'https://n8n.exemplo.com/webhook/x', N8N_WEBHOOK_SECRET: 'curto' }).enabled).toBe(false)
    expect(cfg({ N8N_WEBHOOK_URL: 'http://n8n.exemplo.com/webhook/x', N8N_WEBHOOK_SECRET: SECRET }).enabled).toBe(false)
    expect(cfg({ N8N_WEBHOOK_URL: 'https://u:p@n8n.exemplo.com/x', N8N_WEBHOOK_SECRET: SECRET }).enabled).toBe(false)
    expect(cfg({ N8N_WEBHOOK_URL: 'não é url', N8N_WEBHOOK_SECRET: SECRET }).enabled).toBe(false)
  })
  it('https + segredo de 32+ liga; http só em localhost; filtro de eventos e prazo limitado', () => {
    const on = cfg({ N8N_WEBHOOK_URL: 'https://n8n.exemplo.com/webhook/x', N8N_WEBHOOK_SECRET: SECRET })
    expect(on).toMatchObject({ enabled: true, timeoutMs: 2500 })
    expect(on.events.size).toBe(3)
    expect(cfg({ N8N_WEBHOOK_URL: 'http://localhost:5678/webhook/x', N8N_WEBHOOK_SECRET: SECRET }).enabled).toBe(true)
    const some = cfg({ N8N_WEBHOOK_URL: 'https://n.exemplo.com/', N8N_WEBHOOK_SECRET: SECRET, N8N_EVENTS: 'order.created, foo', N8N_TIMEOUT_MS: '99999' })
    expect([...some.events]).toEqual(['order.created'])
    expect(some.timeoutMs).toBe(2500)
    expect(cfg({ N8N_WEBHOOK_URL: 'https://n.exemplo.com/', N8N_WEBHOOK_SECRET: SECRET, N8N_EVENTS: 'foo' }).enabled).toBe(false)
  })
})

describe('assinatura HMAC', () => {
  it('confere o corpo exato, o segredo e a janela de tempo', async () => {
    const body = '{"a":1}'
    const t = 1797537600
    const h = await signBody(SECRET, body, t)
    expect(h).toMatch(/^t=1797537600,v1=[0-9a-f]{64}$/)
    expect(await verifyBody(SECRET, body, h, t + 10)).toBe(true)
    expect(await verifyBody(SECRET, '{"a":2}', h, t)).toBe(false)
    expect(await verifyBody('x'.repeat(40), body, h, t)).toBe(false)
    expect(await verifyBody(SECRET, body, h, t + 301)).toBe(false)
    expect(await verifyBody(SECRET, body, null, t)).toBe(false)
  })
})

describe('deliver: fire-and-forget', () => {
  const ev = buildEvent('order.created', { tenant: T, order: { id: O, fulfillment: 'pickup', payment_method: 'pix', items_count: 2, created_at: NOW } }, NOW)
  const on: BridgeConfig = bridgeConfig((k) => ({ N8N_WEBHOOK_URL: 'https://n8n.exemplo.com/webhook/ordena', N8N_WEBHOOK_SECRET: SECRET } as Record<string, string>)[k])

  it('desligada ou evento fora do filtro: nenhuma requisição', async () => {
    const f = vi.fn()
    expect(await deliver(bridgeConfig(() => undefined), ev, { fetch: f })).toEqual({ status: 'disabled' })
    expect(await deliver({ ...on, events: new Set(['staff.access_created']) }, ev, { fetch: f })).toEqual({ status: 'filtered' })
    expect(f).not.toHaveBeenCalled()
  })

  it('envia o JSON com cabeçalhos de evento, entrega e assinatura válida; não segue redirecionamento', async () => {
    const f = vi.fn(async () => ({ status: 200 }))
    expect(await deliver(on, ev, { fetch: f, now: () => 1797537600_000 })).toEqual({ status: 'sent', http: 200 })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }]
    expect(url).toBe('https://n8n.exemplo.com/webhook/ordena')
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' })
    expect(init.headers).toMatchObject({ 'X-Ordena-Event': 'order.created', 'X-Ordena-Delivery': ev.id, 'Content-Type': 'application/json' })
    expect(await verifyBody(SECRET, init.body as string, init.headers['X-Ordena-Signature'], 1797537600)).toBe(true)
    expect(JSON.parse(init.body as string)).toEqual(ev)
  })

  it('resposta de erro, falha de rede e demora viram resultado, nunca exceção', async () => {
    expect(await deliver(on, ev, { fetch: async () => ({ status: 500 }) })).toEqual({ status: 'rejected', http: 500 })
    expect(await deliver(on, ev, { fetch: async () => { throw new Error('ECONNREFUSED') } })).toEqual({ status: 'failed' })
    const started = Date.now()
    const never = () => new Promise<{ status: number }>(() => {}) // ignora o sinal de cancelamento
    expect(await deliver({ ...on, timeoutMs: 60 }, ev, { fetch: never })).toEqual({ status: 'timeout' })
    expect(Date.now() - started).toBeLessThan(1000)
    const abortable = (_u: string, i: RequestInit) => new Promise<{ status: number }>((_r, rej) => i.signal?.addEventListener('abort', () => rej(new Error('abort'))))
    expect(await deliver({ ...on, timeoutMs: 60 }, ev, { fetch: abortable })).toEqual({ status: 'timeout' })
  })
})

describe('app: sinal desligado por padrão', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('regra: chave ligada, fora de teste/Storybook/automação e fora de loja de teste', () => {
    const shop = { is_test: false, slug: 'pizzaria-boa' }
    expect(bridgeAllowed({ flag: true, tenant: shop })).toBe(true)
    expect(bridgeAllowed({ flag: false, tenant: shop })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: shop, mode: 'test' })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: shop, storybook: 'true' })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: shop, webdriver: true })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: { is_test: true, slug: 'pizzaria' } })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: { is_test: false, slug: 'qa-dsh-ep7' } })).toBe(false)
    expect(bridgeAllowed({ flag: true, tenant: null })).toBe(false)
  })

  it('sem VITE_N8N_BRIDGE=on, signalBridge não faz nenhuma requisição', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    signalBridge({ type: 'order.created', token: O }, { is_test: false, slug: 'pizzaria-boa' })
    await new Promise((r) => setTimeout(r, 20))
    expect(f).not.toHaveBeenCalled()
  })

  it('o pedido ao servidor leva só o tipo e a referência, para a função do próprio Supabase', () => {
    const r = signalRequest({ type: 'staff.access_created', member_id: M }, { supabaseUrl: 'https://abc.supabase.co/', publishableKey: 'sb_publishable_x', accessToken: 'jwt' })
    expect(r.url).toBe('https://abc.supabase.co/functions/v1/n8n-bridge')
    expect(JSON.parse(r.init.body)).toEqual({ type: 'staff.access_created', member_id: M })
    expect(r.init.headers).toMatchObject({ apikey: 'sb_publishable_x', Authorization: 'Bearer jwt' })
    const anon = signalRequest({ type: 'order.created', token: O }, { supabaseUrl: 'https://abc.supabase.co', publishableKey: 'k' })
    expect(JSON.parse(anon.init.body)).toEqual({ type: 'order.created', token: O })
    expect(anon.init.headers.Authorization).toBe('Bearer k')
    expect(JSON.parse(signalRequest({ type: 'order.status_changed', order_id: O }, { supabaseUrl: 'https://a.co', publishableKey: 'k' }).init.body))
      .toEqual({ type: 'order.status_changed', order_id: O })
  })

  it('sendSignal nunca lança erro, mesmo com a rede fora', async () => {
    await expect(sendSignal({ type: 'order.created', token: O }, (async () => { throw new Error('offline') }) as typeof fetch)).resolves.toBeUndefined()
  })
})
