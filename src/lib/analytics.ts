/*
 * Ponto único de análise de uso (PostHog). Nada aqui envia dado pessoal.
 *
 * - Liga SÓ com VITE_POSTHOG_KEY definida no build (VITE_POSTHOG_HOST é opcional). Sem chave — dev local,
 *   Storybook, testes, CI — tudo vira no-op: o pacote nem é baixado, zero requisição, zero erro.
 * - Mesmo com chave, fica desligado em automação (navigator.webdriver: Playwright) e no Storybook.
 * - O pacote do PostHog é carregado sob demanda (import dinâmico), num pedaço separado do bundle, depois que
 *   a página termina de carregar. Eventos chamados antes disso esperam numa fila curta.
 * - Privacidade: sem autocapture, sem gravação de sessão, sem pesquisas/scripts externos, sem IP; URL e
 *   referência passam por normalizeRoute (token de pedido, slug e ids viram marcadores; query e # caem);
 *   propriedades passam por sanitizeProps (lista fechada de chaves e valores curtos e sem "@").
 */

/** Eventos de alto valor. Acrescente aqui (com as propriedades permitidas) antes de usar. */
export interface AnalyticsEvents {
  /** Tela vista. `route` já normalizada (ex.: /app/:loja/pedidos). */
  page_viewed: { route: string; area: Area }
  /** Copiar link/mensagem pelo ponto único (notify.copy). */
  content_copied: { kind: CopyKind; ok: boolean }
  /** Funcionário adicionado (conta existente) ou convidado (conta nova) na Equipe. */
  team_member_added: { result: 'added' | 'invited'; role: string; tenant_id: string }
  /** Pedido feito na vitrine pública. Sem nome, telefone, endereço, itens ou valores. */
  order_created: { tenant_id: string; fulfillment: string; payment_method: string; items: number; coupon: boolean }
  /** Pedido avançado na fila (Pedidos). */
  order_status_changed: { tenant_id: string; from: string; to: string }
}
export type AnalyticsEventName = keyof AnalyticsEvents
export type Area = 'public' | 'storefront' | 'app' | 'master' | 'auth'
export type CopyKind = 'store_link' | 'welcome_message' | 'access_message' | 'delivery_address'

/** Chaves aceitas em qualquer evento ou perfil. Qualquer outra é descartada. */
const ALLOWED_KEYS = new Set(['route', 'area', 'kind', 'ok', 'result', 'role', 'tenant_id', 'fulfillment', 'payment_method',
  'items', 'coupon', 'from', 'to', 'platform', 'memberships'])

const SAFE_STRING = /^[\w:./-]{1,80}$/

/** Mantém só chaves permitidas e valores simples: texto curto sem espaço/"@", número finito, booleano. */
export function sanitizeProps(props: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  if (!props) return out
  for (const [k, v] of Object.entries(props)) {
    if (!ALLOWED_KEYS.has(k)) continue
    if (typeof v === 'boolean') out[k] = v
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'string' && SAFE_STRING.test(v) && !v.includes('@')) out[k] = v
  }
  return out
}

const PUBLIC_PAGES = new Set(['lojas', 'pedidos', 'entrar', 'cadastro', 'recuperar-senha', 'redefinir-senha', 'privacidade',
  'termos', 'onboarding', 'para-lojistas', 'app', 'master'])
const ID_LIKE = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const SEGMENT = /^[a-z0-9-]{1,40}$/

/**
 * Caminho sem nada que identifique pessoa ou pedido: sem query e #, token do acompanhamento vira :token,
 * a loja vira :loja, ids viram :id e qualquer trecho fora do padrão vira :x.
 */
export function normalizeRoute(path: string): string {
  const clean = path.split(/[?#]/)[0] ?? ''
  const seg = clean.split('/').filter(Boolean)
  if (!seg.length) return '/'
  if (seg[0] === 'pedido') return '/pedido/:token'
  const out: string[] = []
  seg.forEach((s, i) => {
    if (i === 0) out.push(PUBLIC_PAGES.has(s) ? s : ':loja')
    else if (i === 1 && seg[0] === 'app') out.push(':loja')
    else if (ID_LIKE.test(s)) out.push(':id')
    else out.push(SEGMENT.test(s) ? s : ':x')
  })
  return '/' + out.join('/')
}

export function areaOf(route: string): Area {
  if (route.startsWith('/app/')) return 'app'
  if (route.startsWith('/master')) return 'master'
  if (/^\/(entrar|cadastro|recuperar-senha|redefinir-senha|onboarding|app)$/.test(route)) return 'auth'
  if (route.startsWith('/:loja') || route.startsWith('/pedido/')) return 'storefront'
  return 'public'
}

/** Propriedades automáticas do PostHog com URL: ficam só com origem + rota normalizada. */
const URL_PROPS = ['$current_url', '$initial_current_url', '$session_entry_url']
/** De onde a pessoa veio: só a origem (o caminho de outro site pode ter busca, nome, e-mail…). */
const REFERRER_PROPS = ['$referrer', '$initial_referrer', '$session_entry_referrer']
const PATH_PROPS = ['$pathname', '$initial_pathname', '$session_entry_pathname', '$prev_pageview_pathname']
/** Chaves que nunca saem (mesmo as automáticas do PostHog). `token` e `distinct_id` são internos e ficam. */
const SENSITIVE = /e-?mail|phone|telefone|whatsapp|password|senha|hash|cpf|cnpj|document|address|endere|customer|cliente|^\$?title$|\$el_text|\$elements|referring_domain|^\$(initial_)?search|utm_|gclid|fbclid/i

function originOnly(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  try { return new URL(v).origin + '/' } catch { return undefined } // "$direct" e afins caem
}

function safeUrl(v: unknown): unknown {
  if (typeof v !== 'string') return v
  try { const u = new URL(v); return u.origin + normalizeRoute(u.pathname) } catch { return undefined }
}

/** Filtro aplicado pelo PostHog antes de enviar QUALQUER evento (before_send). Exportado para teste. */
export function scrubEvent<T extends { event?: string; properties?: Record<string, unknown>; $set?: unknown; $set_once?: unknown } | null>(ev: T): T {
  if (!ev) return ev
  const p = ev.properties ?? {}
  for (const k of Object.keys(p)) {
    if (URL_PROPS.includes(k)) { const v = safeUrl(p[k]); if (v === undefined) delete p[k]; else p[k] = v }
    else if (REFERRER_PROPS.includes(k)) { const v = originOnly(p[k]); if (v === undefined) delete p[k]; else p[k] = v }
    else if (PATH_PROPS.includes(k)) { if (typeof p[k] === 'string') p[k] = normalizeRoute(p[k] as string); else delete p[k] }
    else if (SENSITIVE.test(k)) delete p[k]
    else if (k === '$set' || k === '$set_once') p[k] = sanitizeProps(p[k] as Record<string, unknown>)
  }
  if (ev.$set) ev.$set = sanitizeProps(ev.$set as Record<string, unknown>)
  if (ev.$set_once) ev.$set_once = sanitizeProps(ev.$set_once as Record<string, unknown>)
  return ev
}

// ---- Motor (fila + carregamento sob demanda) -------------------------------------------------------------

/** O mínimo que usamos do cliente PostHog (facilita o teste com um falso). */
export interface AnalyticsClient {
  capture: (event: string, props?: Record<string, unknown>) => unknown
  identify: (id: string, props?: Record<string, unknown>) => unknown
  reset: () => unknown
}
export interface AnalyticsConfig { key?: string; host?: string; disabled?: boolean }
type Loader = (cfg: Required<Pick<AnalyticsConfig, 'key' | 'host'>>) => Promise<AnalyticsClient>
type Call = (c: AnalyticsClient) => void

export const DEFAULT_HOST = 'https://us.i.posthog.com'
const QUEUE_MAX = 50

export function createAnalytics(config: AnalyticsConfig, loader: Loader) {
  const key = (config.key ?? '').trim()
  const enabled = !!key && !config.disabled
  let client: AnalyticsClient | null = null
  let loading: Promise<void> | null = null
  let queue: Call[] = []

  const start = () => {
    if (!enabled || loading) return
    loading = loader({ key, host: (config.host ?? '').trim() || DEFAULT_HOST })
      .then((c) => { client = c; const q = queue; queue = []; q.forEach((f) => f(c)) })
      .catch(() => { queue = [] }) // falhou o download (rede, bloqueador): segue sem análise, sem erro na tela
  }
  const run = (f: Call) => {
    if (!enabled) return
    if (client) { try { f(client) } catch { /* nunca quebra a tela */ } return }
    if (queue.length < QUEUE_MAX) queue.push(f)
    start()
  }

  return {
    enabled,
    /** Começa a baixar o PostHog (chamado pelo app depois da carga da página). No-op sem chave. */
    start,
    trackEvent<N extends AnalyticsEventName>(name: N, props: AnalyticsEvents[N]) {
      const clean = sanitizeProps(props as unknown as Record<string, unknown>)
      // a tela vista vai como $pageview, o evento que os painéis de tráfego do PostHog entendem
      run((c) => c.capture(name === 'page_viewed' ? '$pageview' : name, clean))
    },
    /** Liga os próximos eventos a uma pessoa pelo id interno (nunca e-mail ou telefone). */
    identifyUser(userId: string, props?: { platform?: boolean; memberships?: number }) {
      if (!ID_LIKE.test(userId)) return
      const clean = sanitizeProps(props)
      run((c) => c.identify(userId, clean))
    },
    /** Esquece a pessoa neste aparelho (logout). */
    resetAnalytics() { run((c) => c.reset()) },
  }
}

// ---- Instância do app --------------------------------------------------------------------------------------

function automated() {
  return typeof navigator !== 'undefined' && navigator.webdriver === true
}

// Só leituras estáticas (import.meta.env.X): o Vite troca cada uma pelo valor e não embute mais nada.
// Ler o objeto inteiro (import.meta.env as Record) fazia o bundle público carregar TODAS as variáveis VITE_*,
// inclusive as que a Vercel cria sozinha (mensagem e autor do commit, repositório, IDs do projeto e do deploy).
const env = {
  key: import.meta.env.VITE_POSTHOG_KEY as string | undefined,
  host: import.meta.env.VITE_POSTHOG_HOST as string | undefined,
  mode: import.meta.env.MODE,
  storybook: import.meta.env.STORYBOOK as string | boolean | undefined,
}
const analytics = createAnalytics({
  key: typeof env.key === 'string' ? env.key : undefined,
  host: typeof env.host === 'string' ? env.host : undefined,
  disabled: env.mode === 'test' || !!env.storybook || automated(),
}, async ({ key, host }) => (await import('@/lib/posthog-loader')).initPostHog(key, host, scrubEvent))

export const analyticsEnabled = analytics.enabled
export const startAnalytics = analytics.start
export const trackEvent = analytics.trackEvent
export const identifyUser = analytics.identifyUser
export const resetAnalytics = analytics.resetAnalytics
