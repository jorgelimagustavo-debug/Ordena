// Leitor de Markdown mínimo para os documentos legais (docs/legal/*.md).
// Gera blocos de dados; a tela monta os elementos React. Nada vira HTML cru (sem dangerouslySetInnerHTML).

export type Inline = { kind: 'text' | 'strong' | 'code'; text: string }
export type Block =
  | { type: 'h1' | 'h2' | 'h3'; text: string; id: string }
  | { type: 'p'; inlines: Inline[] }
  | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'quote'; inlines: Inline[] }

/** id estável para âncoras: "3. Para que usamos" → "3-para-que-usamos". */
export function slugify(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
}

/** **negrito** e `código`; o resto é texto literal (asteriscos soltos ficam como estão). */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ kind: 'text', text: src.slice(last, m.index) })
    out.push(m[1] !== undefined ? { kind: 'strong', text: m[1] } : { kind: 'code', text: m[2] })
    last = m.index + m[0].length
  }
  if (last < src.length) out.push({ kind: 'text', text: src.slice(last) })
  // *itálico* simples vira texto sem os asteriscos
  return out.map((i) => i.kind === 'text' ? { ...i, text: i.text.replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, '$1$2') } : i)
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = []
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  let para: string[] = []
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null
  let quote: string[] = []
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', inlines: parseInline(para.join(' ')) })
    if (list) blocks.push({ type: list.type, items: list.items.map(parseInline) })
    if (quote.length) blocks.push({ type: 'quote', inlines: parseInline(quote.join(' ')) })
    para = []; list = null; quote = []
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) { flush(); continue }
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    if (h) { flush(); const t = h[2].trim(); blocks.push({ type: (['h1', 'h2', 'h3'] as const)[h[1].length - 1], text: t, id: slugify(t) }); continue }
    if (/^\|/.test(line)) { flush(); continue } // tabelas: não são usadas nos documentos públicos
    const q = /^>\s?(.*)$/.exec(line)
    if (q) { if (para.length || list) flush(); quote.push(q[1]); continue }
    const ul = /^\s*[-*]\s+(.*)$/.exec(line)
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ul || ol) {
      const type = ul ? 'ul' : 'ol'
      if (para.length || quote.length || (list && list.type !== type)) flush()
      list ??= { type, items: [] }
      list.items.push((ul ?? ol)![1])
      continue
    }
    if (list && /^\s{2,}\S/.test(raw)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue }
    if (list || quote.length) flush()
    para.push(line.trim())
  }
  flush()
  return blocks
}
