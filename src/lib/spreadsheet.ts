// Leitura de planilhas no navegador (etapa 7): CSV e Excel (.xlsx), sem bibliotecas externas.
// Segurança: confere extensão, tamanho e conteúdo real (assinatura do arquivo), limita descompressão
// (proteção contra "zip bomb"), recusa XML com DOCTYPE/entidades e nunca executa fórmulas — de uma
// célula com fórmula só se usa o último valor salvo pelo Excel, como texto/número. O servidor valida
// tudo de novo; aqui é só a primeira barreira e a montagem da prévia.

export type Cell = string | number
export interface Sheet { kind: 'csv' | 'xlsx'; rows: Cell[][] }

export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MAX_ROWS = 1000 // linhas de produtos (sem contar o cabeçalho)
const MAX_COLS = 50
const MAX_CELL = 2000
const MAX_UNZIPPED = 30 * 1024 * 1024
const MAX_ZIP_ENTRIES = 2000

export class SheetError extends Error {}

// eslint-disable-next-line no-control-regex -- de propósito: remove caracteres de controle das células
const cleanCell = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').slice(0, MAX_CELL)

// ---------------------------------------------------------------------------
// Texto (CSV)
// ---------------------------------------------------------------------------
/** UTF-8 (com ou sem BOM); se não for UTF-8 válido, Windows-1252 (CSV salvo pelo Excel no Brasil). */
export function decodeText(bytes: Uint8Array): string {
  let b = bytes
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}

function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  let best = ',', bestCount = -1
  for (const d of [';', ',', '\t']) {
    let n = 0, q = false
    for (const ch of firstLine) { if (ch === '"') q = !q; else if (!q && ch === d) n++ }
    if (n > bestCount) { best = d; bestCount = n }
  }
  return best
}

/** CSV (RFC 4180): aspas, aspas duplicadas, quebras de linha dentro de aspas, ; , ou tabulação. */
export function parseCsv(text: string): string[][] {
  const d = detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  const push = () => { if (row.length < MAX_COLS) row.push(cleanCell(cell)); cell = '' }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += ch
    } else if (ch === '"' && cell === '') q = true
    else if (ch === d) push()
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      push(); rows.push(row); row = []
      if (rows.length > MAX_ROWS + 1) break
    } else cell += ch
  }
  if (cell !== '' || row.length) { push(); rows.push(row) }
  return rows
}

// ---------------------------------------------------------------------------
// ZIP (o .xlsx é um ZIP de arquivos XML)
// ---------------------------------------------------------------------------
async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > limit) { await reader.cancel(); throw new SheetError('Arquivo Excel grande demais ou corrompido.') }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

/** Lê do ZIP só os arquivos pedidos, com limite de tamanho descompactado. */
export async function readZip(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const bad = () => new SheetError('Arquivo Excel inválido ou corrompido. Salve de novo como .xlsx ou exporte como CSV.')
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw bad()
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  if (count > MAX_ZIP_ENTRIES || p >= bytes.length) throw bad()
  const out = new Map<string, Uint8Array>()
  let budget = MAX_UNZIPPED
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) throw bad()
    const flags = dv.getUint16(p + 8, true)
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const usize = dv.getUint32(p + 24, true)
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + xlen + clen
    if (!wanted(name)) continue
    if (flags & 1) throw new SheetError('Planilhas protegidas por senha não são aceitas.')
    if (csize === 0xffffffff || usize === 0xffffffff || usize > budget) throw new SheetError('Arquivo Excel grande demais.')
    if (local + 30 > bytes.length || dv.getUint32(local, true) !== 0x04034b50) throw bad()
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    if (start + csize > bytes.length) throw bad()
    const raw = bytes.subarray(start, start + csize)
    let data: Uint8Array
    if (method === 0) data = raw
    else if (method === 8) data = await inflateRaw(raw, Math.min(usize, budget))
    else throw bad()
    budget -= data.length
    out.set(name, data)
  }
  return out
}

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------
function xmlText(bytes: Uint8Array | undefined): string {
  if (!bytes) return ''
  const s = new TextDecoder().decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new SheetError('Arquivo Excel com conteúdo não permitido.')
  return s
}
const unescapeXml = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const safeChar = (n: number) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '')
const attr = (tag: string, name: string) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) ?? [])[1]
/** Junta o texto de todos os <t> (texto simples e trechos com formatação). */
const runText = (xml: string) => { let t = ''; for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)) t += m[1]; return unescapeXml(t) }

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? ''
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export async function parseXlsx(bytes: Uint8Array): Promise<Cell[][]> {
  const files = await readZip(bytes, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels'
    || n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
  const wb = xmlText(files.get('xl/workbook.xml'))
  if (!wb) throw new SheetError('Arquivo Excel inválido ou corrompido. Salve de novo como .xlsx ou exporte como CSV.')
  // primeira aba visível
  const sheetTag = [...wb.matchAll(/<sheet\s[^>]*\/?>/g)].map((m) => m[0]).find((t) => !/state="(hidden|veryHidden)"/.test(t))
  const rid = sheetTag && (attr(sheetTag, 'r:id') ?? attr(sheetTag, '[a-zA-Z0-9]+:id'))
  const rels = xmlText(files.get('xl/_rels/workbook.xml.rels'))
  const target = rid ? [...rels.matchAll(/<Relationship\s[^>]*\/?>/g)].map((m) => m[0]).find((t) => attr(t, 'Id') === rid) : undefined
  let path = target ? attr(target, 'Target') : undefined
  if (path) path = path.startsWith('/') ? path.slice(1) : `xl/${path.replace(/^\.\//, '')}`
  const sheet = xmlText(files.get(path ?? '') ?? files.get('xl/worksheets/sheet1.xml'))
  if (!sheet) throw new SheetError('Não encontrei nenhuma aba com dados na planilha.')

  const shared: string[] = []
  for (const m of xmlText(files.get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(runText(m[1]))

  const rows: Cell[][] = []
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r') ?? rows.length + 1) - 1
    if (r > MAX_ROWS + 1) break
    const row: Cell[] = []
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = cm[1], body = cm[2] ?? ''
      const ci = colIndex(attr(head, 'r') ?? '')
      if (ci < 0 || ci >= MAX_COLS) continue
      const t = attr(head, 't') ?? 'n'
      const v = /<v>([^<]*)<\/v>/.exec(body)?.[1]
      let val: Cell = ''
      if (t === 's') val = shared[Number(v)] ?? ''
      else if (t === 'inlineStr') val = runText(body)
      else if (t === 'str') val = unescapeXml(v ?? '') // resultado salvo de fórmula de texto (fórmula não é executada)
      else if (t === 'b') val = v === '1' ? 'sim' : 'não'
      else if (t === 'e') val = ''
      else if (v !== undefined && v !== '') { const n = Number(v); val = Number.isFinite(n) ? n : '' }
      while (row.length < ci) row.push('')
      row[ci] = typeof val === 'string' ? cleanCell(val) : val
    }
    while (rows.length < r) rows.push([])
    rows[r] = row
  }
  return rows
}

// ---------------------------------------------------------------------------
// Entrada única
// ---------------------------------------------------------------------------
export async function readSpreadsheet(name: string, bytes: Uint8Array): Promise<Sheet> {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (bytes.length === 0) throw new SheetError('O arquivo está vazio.')
  if (bytes.length > MAX_FILE_BYTES) throw new SheetError('Arquivo maior que 5 MB.')
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  let rows: Cell[][]
  let kind: Sheet['kind']
  if (ext === 'xlsx') {
    if (!isZip) throw new SheetError('Este arquivo não é um Excel .xlsx válido.')
    kind = 'xlsx'; rows = await parseXlsx(bytes)
  } else if (ext === 'csv' || ext === 'txt') {
    const head = bytes.subarray(0, 4096)
    if (isZip || head.includes(0)) throw new SheetError('Este arquivo não é um CSV de texto. Se for do Excel, envie como .xlsx.')
    kind = 'csv'; rows = parseCsv(decodeText(bytes))
  } else if (ext === 'xls' || ext === 'ods' || ext === 'numbers') {
    throw new SheetError('Formato antigo ou de outro programa. No Excel, use "Salvar como" → Pasta de Trabalho do Excel (.xlsx) ou CSV.')
  } else {
    throw new SheetError('Formato não aceito. Envie uma planilha CSV ou Excel (.xlsx), ou o cardápio em PDF ou foto (JPG, PNG ou WebP).')
  }
  if (rows.length > MAX_ROWS + 1) throw new SheetError('A planilha tem mais de 1.000 linhas de produtos. Divida em arquivos menores.')
  rows = Array.from(rows, (r) => (r ?? []).map((c) => (typeof c === 'string' ? c.trim() : c)))
  while (rows.length && rows[rows.length - 1].every((c) => c === '')) rows.pop()
  if (!rows.some((r) => r.some((c) => c !== ''))) throw new SheetError('Não encontrei dados na planilha.')
  return { kind, rows }
}

// ---------------------------------------------------------------------------
// Colunas
// ---------------------------------------------------------------------------
export type Field = 'name' | 'category' | 'description' | 'price'
export type ColumnMap = Record<Field, number> // -1 = não usar
export const FIELD_LABELS: Record<Field, string> = { name: 'Nome do produto', category: 'Categoria', description: 'Descrição', price: 'Preço' }

const norm = (s: Cell) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const HINTS: Record<Field, string[]> = {
  name: ['produto', 'nome', 'item', 'prato', 'nome do produto', 'descricao do produto'],
  category: ['categoria', 'secao', 'grupo', 'tipo'],
  description: ['descricao', 'ingredientes', 'detalhes', 'observacao'],
  price: ['preco', 'valor', 'preco r', 'valor r', 'preco unitario', 'preco venda'],
}

/** Sugere colunas pelo cabeçalho. Sem cabeçalho reconhecível, devolve tudo -1. */
export function guessColumns(header: Cell[]): ColumnMap {
  const h = header.map(norm)
  const map: ColumnMap = { name: -1, category: -1, description: -1, price: -1 }
  const used = new Set<number>()
  for (const f of ['price', 'category', 'name', 'description'] as Field[]) {
    let i = h.findIndex((x, k) => !used.has(k) && HINTS[f].includes(x))
    if (i < 0) i = h.findIndex((x, k) => !used.has(k) && x !== '' && HINTS[f].some((w) => x.startsWith(w)))
    if (i >= 0) { map[f] = i; used.add(i) }
  }
  return map
}

export const hasHeader = (map: ColumnMap) => map.name >= 0

export interface ImportRow { name: Cell; category: Cell; description: Cell; price: Cell }
/** Linhas para o servidor (texto/número como estão; o servidor interpreta o preço). */
export function buildRows(rows: Cell[][], map: ColumnMap, skipHeader: boolean): ImportRow[] {
  const get = (r: Cell[], i: number): Cell => (i >= 0 ? r[i] ?? '' : '')
  return rows.slice(skipHeader ? 1 : 0)
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => ({ name: get(r, map.name), category: get(r, map.category), description: get(r, map.description), price: get(r, map.price) }))
}

/** Modelo para baixar: só o cabeçalho (sem produtos de exemplo), separado por ; como o Excel brasileiro. */
export const TEMPLATE_CSV = '﻿categoria;produto;descricao;preco\r\n'
