// Prévia do link da loja (etapa 4): título, descrição, imagem (og:/twitter:) e JSON-LD por loja.
// Usado pela função da Vercel em api/loja.ts, que serve o mesmo index.html com estas tags no <head>,
// para WhatsApp, Instagram, Facebook e Google (que não executam o JavaScript da página).
// Só usa dados reais da vitrine pública (get_storefront); nada é inventado.

export const STORE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/
/** Rotas do app que nunca são lojas (espelho de reserved_slugs + rotas do App.tsx). */
export const APP_ROUTES = new Set([
  'app', 'master', 'admin', 'api', 'login', 'signup', 'cadastro', 'entrar', 'loja', 'planos', 'precos', 'pricing',
  'onboarding', 'auth', 'www', 'ordena', 'suporte', 'help', 'static', 'assets', 'termos', 'privacidade',
  'redefinir-senha', 'recuperar-senha', 'pedido', 'pedidos', 'para-lojistas', 'lojas', 'index.html',
])

export const isStoreSlug = (s: string) => STORE_SLUG_RE.test(s) && !APP_ROUTES.has(s)

interface SfLike {
  preparing?: boolean
  tenant?: { slug?: string; name?: string; is_test?: boolean }
  settings?: {
    description?: string | null; logo_path?: string | null; cover_path?: string | null
    address_line?: string | null; neighborhood?: string | null; city?: string | null
    accepts_delivery?: boolean; accepts_pickup?: boolean; segment?: string | null
  }
  products?: { image_path?: string | null; is_featured?: boolean }[]
}

export interface StoreMeta {
  title: string
  description: string
  url: string
  image: string
  imageAlt: string
  noindex: boolean
  jsonld: Record<string, unknown> | null
}

const SEGMENT_TYPE: Record<string, string> = {
  pizzaria: 'Restaurant', hamburgueria: 'FastFoodRestaurant', restaurante: 'Restaurant',
  sorveteria: 'IceCreamShop', cafeteria: 'CafeOrCoffeeShop', outro: 'FoodEstablishment',
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`
}

export function assetUrl(supabaseUrl: string, path?: string | null): string | null {
  if (!path) return null
  if (/^https?:\/\//.test(path)) return path
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/tenant-public/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** Monta as tags de uma loja. Retorna null quando a resposta não é de uma loja. */
export function buildStoreMeta(sf: SfLike | null | undefined, opts: { origin: string; supabaseUrl: string }): StoreMeta | null {
  const name = sf?.tenant?.name?.trim()
  const slug = sf?.tenant?.slug
  if (!sf || !name || !slug) return null
  const origin = opts.origin.replace(/\/$/, '')
  const url = `${origin}/${slug}`
  const fallbackImage = `${origin}/icon-512.png`

  if (sf.preparing) {
    return {
      title: `${name} — Loja em preparação`,
      description: `${name} está preparando o cardápio digital. Volte em breve para fazer seu pedido.`,
      url, image: fallbackImage, imageAlt: name, noindex: true, jsonld: null,
    }
  }

  const s = sf.settings ?? {}
  const services = [s.accepts_delivery && 'entrega', s.accepts_pickup && 'retirada'].filter(Boolean) as string[]
  const description = clip(
    s.description?.trim() ||
      `Faça seu pedido em ${name} pelo cardápio digital${services.length ? ` (${services.join(' e ')})` : ''}.`,
    160,
  )
  const products = sf.products ?? []
  const productImage = (products.find((p) => p.is_featured && p.image_path) ?? products.find((p) => p.image_path))?.image_path
  const image = assetUrl(opts.supabaseUrl, s.cover_path) ?? assetUrl(opts.supabaseUrl, s.logo_path) ?? assetUrl(opts.supabaseUrl, productImage) ?? fallbackImage
  const address = [s.address_line, s.neighborhood, s.city].map((x) => x?.trim()).filter(Boolean).join(', ')

  const jsonld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': SEGMENT_TYPE[s.segment ?? ''] ?? 'FoodEstablishment',
    name, url, image, description, hasMenu: url,
  }
  if (address) jsonld.address = address
  if (s.city?.trim()) jsonld.areaServed = s.city.trim()

  return {
    title: `${name} — Cardápio e pedidos online`,
    description, url, image, imageAlt: name,
    noindex: Boolean(sf.tenant?.is_test),
    jsonld: sf.tenant?.is_test ? null : jsonld,
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** JSON dentro de <script>: impede fechar a tag ou abrir comentário HTML. */
const jsonForScript = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export function metaTags(m: StoreMeta): string {
  const tags = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ORDENA" />`,
    `<meta property="og:locale" content="pt_BR" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(m.url)}" />`,
    `<meta property="og:image" content="${esc(m.image)}" />`,
    `<meta property="og:image:alt" content="${esc(m.imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`,
    `<meta name="twitter:image" content="${esc(m.image)}" />`,
    `<link rel="canonical" href="${esc(m.url)}" />`,
  ]
  if (m.noindex) tags.push(`<meta name="robots" content="noindex, nofollow" />`)
  if (m.jsonld) tags.push(`<script type="application/ld+json">${jsonForScript(m.jsonld)}</script>`)
  return tags.join('\n    ')
}

/** Troca <title> e a descrição do index.html e acrescenta as tags antes de </head>. */
export function injectStoreMeta(html: string, m: StoreMeta): string {
  if (!html.includes('</head>')) return html
  return html
    // Substituições por função: o texto da loja pode conter "$&", "$'"… (ex.: "R$"), que viram padrões numa string.
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(m.title)}</title>`)
    .replace(/<meta\s+name="description"[^>]*>/, () => `<meta name="description" content="${esc(m.description)}" />`)
    .replace('</head>', () => `    ${metaTags(m)}\n  </head>`)
}
