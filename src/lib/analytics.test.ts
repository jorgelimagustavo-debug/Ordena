import { describe, expect, it, vi } from 'vitest'
import { analyticsEnabled, areaOf, createAnalytics, DEFAULT_HOST, normalizeRoute, sanitizeProps, scrubEvent, trackEvent, type AnalyticsClient } from './analytics'

const fakeClient = () => ({ capture: vi.fn(), identify: vi.fn(), reset: vi.fn() }) satisfies AnalyticsClient
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('desligado sem chave (dev, Storybook, testes, CI)', () => {
  it('a instância do app está desligada nos testes e não faz nada', () => {
    expect(analyticsEnabled).toBe(false)
    expect(() => trackEvent('page_viewed', { route: '/', area: 'public' })).not.toThrow()
  })
  it('sem chave: o pacote nunca é carregado, nada é enviado', async () => {
    const loader = vi.fn(async () => fakeClient())
    for (const key of [undefined, '', '   ']) {
      const a = createAnalytics({ key }, loader)
      expect(a.enabled).toBe(false)
      a.start(); a.trackEvent('order_created', { tenant_id: 't', fulfillment: 'delivery', payment_method: 'pix', items: 2, coupon: false })
      a.identifyUser('2ea6de69-6406-473a-b9bf-fef3956b01e7'); a.resetAnalytics()
    }
    await flush()
    expect(loader).not.toHaveBeenCalled()
  })
  it('com chave mas marcado como desligado (automação/Storybook): também não carrega', async () => {
    const loader = vi.fn(async () => fakeClient())
    const a = createAnalytics({ key: 'phc_x', disabled: true }, loader)
    a.trackEvent('page_viewed', { route: '/', area: 'public' }); await flush()
    expect(a.enabled).toBe(false); expect(loader).not.toHaveBeenCalled()
  })
})

describe('ligado (com chave)', () => {
  it('carrega sob demanda uma vez, com host padrão, e entrega a fila na ordem', async () => {
    const c = fakeClient(); const loader = vi.fn(async () => c)
    const a = createAnalytics({ key: ' phc_x ' }, loader)
    expect(loader).not.toHaveBeenCalled() // nada antes do primeiro uso / start
    a.trackEvent('page_viewed', { route: '/lojas', area: 'public' })
    a.trackEvent('content_copied', { kind: 'store_link', ok: true })
    await flush()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(loader).toHaveBeenCalledWith({ key: 'phc_x', host: DEFAULT_HOST })
    expect(c.capture.mock.calls).toEqual([['$pageview', { route: '/lojas', area: 'public' }], ['content_copied', { kind: 'store_link', ok: true }]])
    a.resetAnalytics(); expect(c.reset).toHaveBeenCalled()
  })
  it('usa VITE_POSTHOG_HOST quando informado', async () => {
    const loader = vi.fn(async () => fakeClient())
    createAnalytics({ key: 'k', host: 'https://eu.i.posthog.com' }, loader).start(); await flush()
    expect(loader).toHaveBeenCalledWith({ key: 'k', host: 'https://eu.i.posthog.com' })
  })
  it('falha ao baixar o pacote (bloqueador/rede) não lança erro e descarta a fila', async () => {
    const a = createAnalytics({ key: 'k' }, async () => { throw new Error('bloqueado') })
    a.trackEvent('page_viewed', { route: '/', area: 'public' })
    await flush()
    expect(() => a.trackEvent('page_viewed', { route: '/', area: 'public' })).not.toThrow()
  })
  it('identifica só por id interno (nunca e-mail)', async () => {
    const c = fakeClient(); const a = createAnalytics({ key: 'k' }, async () => c)
    a.identifyUser('pessoa@exemplo.com'); a.identifyUser('2ea6de69-6406-473a-b9bf-fef3956b01e7', { platform: false, memberships: 2 })
    await flush()
    expect(c.identify.mock.calls).toEqual([['2ea6de69-6406-473a-b9bf-fef3956b01e7', { platform: false, memberships: 2 }]])
  })
  it('propriedades passam pela sanitização antes de sair', async () => {
    const c = fakeClient(); const a = createAnalytics({ key: 'k' }, async () => c)
    // forçando dados proibidos por fora do tipo, como faria um erro de programação
    a.trackEvent('order_created', { tenant_id: 't-1', fulfillment: 'delivery', payment_method: 'pix', items: 3, coupon: true,
      customer_name: 'Maria', customer_phone: '41999990000', email: 'a@b.com', password: 'x' } as never)
    await flush()
    expect(c.capture).toHaveBeenCalledWith('order_created', { tenant_id: 't-1', fulfillment: 'delivery', payment_method: 'pix', items: 3, coupon: true })
  })
})

describe('sanitizeProps', () => {
  it('descarta chaves fora da lista, texto com espaço/@ ou longo, objetos e números inválidos', () => {
    expect(sanitizeProps({ route: '/app/:loja', role: 'courier', ok: true, items: 2, nome: 'Ana', token: 'abc', kind: 'a b',
      from: 'x@y.com', to: 'z'.repeat(81), area: { a: 1 } as never, tenant_id: NaN as never })).toEqual({ route: '/app/:loja', role: 'courier', ok: true, items: 2 })
    expect(sanitizeProps(undefined)).toEqual({})
  })
})

describe('normalizeRoute', () => {
  it.each([
    ['/', '/'],
    ['/lojas?q=pizza#topo', '/lojas'],
    ['/pedido/9f3c1a2b7d8e4f00aa11bb22cc33dd44', '/pedido/:token'],
    ['/morge', '/:loja'],
    ['/pizzaria-exemplo?mesa=4', '/:loja'],
    ['/app/morge/pedidos', '/app/:loja/pedidos'],
    ['/app/qa-dsh-o1/cardapio/importar', '/app/:loja/cardapio/importar'],
    ['/master/estabelecimentos/2ea6de69-6406-473a-b9bf-fef3956b01e7', '/master/estabelecimentos/:id'],
    ['/redefinir-senha#access_token=abc&type=invite', '/redefinir-senha'],
    ['/app/x/Algo Estranho', '/app/:loja/:x'],
  ])('%s → %s', (inp, out) => expect(normalizeRoute(inp)).toBe(out))
  it('área da rota', () => {
    expect(areaOf('/app/:loja/pedidos')).toBe('app')
    expect(areaOf('/master/planos')).toBe('master')
    expect(areaOf('/entrar')).toBe('auth')
    expect(areaOf('/:loja')).toBe('storefront')
    expect(areaOf('/pedido/:token')).toBe('storefront')
    expect(areaOf('/lojas')).toBe('public')
  })
})

describe('scrubEvent (before_send do PostHog)', () => {
  it('limpa URL, caminho, referência e chaves sensíveis, mantendo token e distinct_id internos', () => {
    const ev = scrubEvent({ event: '$pageview', properties: {
      token: 'phc_projeto', distinct_id: 'd1', $current_url: 'https://ordenaapp.com.br/pedido/abc123?x=1#y', $pathname: '/app/morge/equipe',
      $referrer: 'https://www.google.com/search?q=meu+nome', $initial_referrer: '$direct', $prev_pageview_pathname: '/morge',
      $title: 'Pizzaria', title: 'Pizzaria', customer_phone: '41', $el_text: 'Senha', $search_engine: 'google', utm_source: 'x', $browser: 'Chrome',
      $set: { email: 'a@b.com', role: 'owner' },
    }, $set_once: { phone: '1', platform: true } })
    expect(ev.properties).toEqual({ token: 'phc_projeto', distinct_id: 'd1', $current_url: 'https://ordenaapp.com.br/pedido/:token',
      $pathname: '/app/:loja/equipe', $referrer: 'https://www.google.com/', $prev_pageview_pathname: '/:loja', $browser: 'Chrome', $set: { role: 'owner' } })
    expect(ev.$set_once).toEqual({ platform: true })
  })
  it('evento nulo (descartado por outro filtro) segue nulo', () => { expect(scrubEvent(null)).toBeNull() })
})
