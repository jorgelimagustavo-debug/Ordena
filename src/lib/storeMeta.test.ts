import { describe, expect, it } from 'vitest'
import { assetUrl, buildStoreMeta, injectStoreMeta, isStoreSlug } from './storeMeta'

const opts = { origin: 'https://ordenaapp.com.br', supabaseUrl: 'https://proj.supabase.co' }
const INDEX = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="description" content="ORDENA — cardápio digital, pedidos, entregas e gestão para restaurantes e deliveries." />
    <title>ORDENA</title>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`

const store = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
  tenant: { slug: 'pizzaria-boa', name: 'Pizzaria Boa', is_test: false },
  settings: {
    description: null, logo_path: null, cover_path: null, address_line: 'Rua A, 10', neighborhood: 'Centro', city: 'Curitiba',
    accepts_delivery: true, accepts_pickup: true, segment: 'pizzaria', ...settings,
  },
  products: [],
  ...over,
})

describe('isStoreSlug', () => {
  it('aceita slugs de loja e recusa rotas do app e formatos inválidos', () => {
    expect(isStoreSlug('morge')).toBe(true)
    expect(isStoreSlug('qa-vitrine-1209')).toBe(true)
    for (const s of ['app', 'entrar', 'cadastro', 'pedido', 'api', 'ab', '-x-', 'Morge', 'a_b', 'x'.repeat(49)]) expect(isStoreSlug(s)).toBe(false)
  })
})

describe('buildStoreMeta', () => {
  it('sem resposta de loja, não gera nada', () => {
    expect(buildStoreMeta(null, opts)).toBeNull()
    expect(buildStoreMeta({} as never, opts)).toBeNull()
  })

  it('usa a descrição da loja e a capa; JSON-LD pelo segmento com endereço real', () => {
    const m = buildStoreMeta(store({}, { description: 'A melhor pizza de lenha.', cover_path: 't1/cover/a b.jpg', logo_path: 't1/logo/l.jpg' }), opts)!
    expect(m.title).toBe('Pizzaria Boa — Cardápio e pedidos online')
    expect(m.description).toBe('A melhor pizza de lenha.')
    expect(m.url).toBe('https://ordenaapp.com.br/pizzaria-boa')
    expect(m.image).toBe('https://proj.supabase.co/storage/v1/object/public/tenant-public/t1/cover/a%20b.jpg')
    expect(m.noindex).toBe(false)
    expect(m.jsonld).toMatchObject({ '@type': 'Restaurant', name: 'Pizzaria Boa', address: 'Rua A, 10, Centro, Curitiba', areaServed: 'Curitiba' })
  })

  it('sem descrição, monta uma só com dados reais (serviços oferecidos)', () => {
    expect(buildStoreMeta(store(), opts)!.description).toBe('Faça seu pedido em Pizzaria Boa pelo cardápio digital (entrega e retirada).')
    expect(buildStoreMeta(store({}, { accepts_delivery: false }), opts)!.description).toBe('Faça seu pedido em Pizzaria Boa pelo cardápio digital (retirada).')
  })

  it('imagem: capa > logo > produto em destaque > produto > ícone do ORDENA', () => {
    expect(buildStoreMeta(store({}, { logo_path: 't/l.png' }), opts)!.image).toMatch(/t\/l\.png$/)
    const prods = [{ image_path: 't/p1.jpg' }, { image_path: 't/p2.jpg', is_featured: true }]
    expect(buildStoreMeta(store({ products: prods }), opts)!.image).toMatch(/t\/p2\.jpg$/)
    expect(buildStoreMeta(store({ products: [{ image_path: null }] }), opts)!.image).toBe('https://ordenaapp.com.br/icon-512.png')
  })

  it('descrição longa é cortada em até 160 caracteres sem quebrar palavra', () => {
    const d = buildStoreMeta(store({}, { description: 'palavra '.repeat(60) }), opts)!.description
    expect(d.length).toBeLessThanOrEqual(160)
    expect(d.endsWith('palavra…')).toBe(true)
  })

  it('loja de teste não é indexada e não publica JSON-LD', () => {
    const m = buildStoreMeta(store({ tenant: { slug: 'qa-x', name: 'QA', is_test: true } }), opts)!
    expect(m.noindex).toBe(true)
    expect(m.jsonld).toBeNull()
  })

  it('loja em preparação: sem cardápio, não indexada', () => {
    const m = buildStoreMeta({ preparing: true, tenant: { slug: 'nova', name: 'Nova', is_test: false } }, opts)!
    expect(m.title).toBe('Nova — Loja em preparação')
    expect(m.noindex).toBe(true)
    expect(m.jsonld).toBeNull()
  })

  it('assetUrl mantém URLs absolutas', () => {
    expect(assetUrl(opts.supabaseUrl, 'https://cdn/x.jpg')).toBe('https://cdn/x.jpg')
    expect(assetUrl(opts.supabaseUrl, null)).toBeNull()
  })
})

describe('injectStoreMeta', () => {
  it('troca título e descrição e acrescenta og:/twitter:/canonical/JSON-LD antes de </head>', () => {
    const out = injectStoreMeta(INDEX, buildStoreMeta(store({}, { cover_path: 'c.jpg' }), opts)!)
    expect(out).toContain('<title>Pizzaria Boa — Cardápio e pedidos online</title>')
    expect(out.match(/<title>/g)).toHaveLength(1)
    expect(out.match(/name="description"/g)).toHaveLength(1)
    expect(out).toContain('<meta property="og:image" content="https://proj.supabase.co/storage/v1/object/public/tenant-public/c.jpg" />')
    expect(out).toContain('<link rel="canonical" href="https://ordenaapp.com.br/pizzaria-boa" />')
    expect(out).toContain('application/ld+json')
    expect(out.indexOf('og:title')).toBeLessThan(out.indexOf('</head>'))
    expect(out).toContain('<script type="module" crossorigin src="/assets/index-abc.js"></script>')
    expect(out).not.toContain('noindex')
  })

  it('escapa HTML no nome/descrição e não deixa fechar o <script> do JSON-LD', () => {
    const evil = store({ tenant: { slug: 'x-y', name: 'Bar "do Zé" <b>&</b>', is_test: false } }, { description: 'Oi </script><script>alert(1)</script>' })
    const out = injectStoreMeta(INDEX, buildStoreMeta(evil, opts)!)
    expect(out).not.toContain('<script>alert(1)')
    expect(out).toContain('Bar &quot;do Zé&quot; &lt;b&gt;&amp;&lt;/b&gt;')
    const ld = out.slice(out.indexOf('application/ld+json'))
    expect(ld.slice(0, ld.indexOf('</script>'))).not.toMatch(/<\/script|<script/i)
  })

  it('textos com "$&" e "$\'" (ex.: preços) não viram padrões de substituição', () => {
    const out = injectStoreMeta(INDEX, buildStoreMeta(store({}, { description: "Combo R$& e R$' e $1 hoje" }), opts)!)
    expect(out).toContain(`content="Combo R$&amp; e R$' e $1 hoje"`)
    expect(out.match(/<\/head>/g)).toHaveLength(1)
  })

  it('HTML sem </head> volta intacto', () => {
    expect(injectStoreMeta('<p>x</p>', buildStoreMeta(store(), opts)!)).toBe('<p>x</p>')
  })
})
