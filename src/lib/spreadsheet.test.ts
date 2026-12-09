/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildRows, decodeText, guessColumns, parseCsv, parseXlsx, readSpreadsheet, SheetError, TEMPLATE_CSV } from './spreadsheet'

// ---- monta um .xlsx mínimo (ZIP) para os testes, com arquivos guardados ou comprimidos ----
const enc = new TextEncoder()
async function deflateRaw(data: Uint8Array) {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(s).arrayBuffer())
}
async function zip(files: Record<string, string | Uint8Array>, opts: { deflate?: boolean; fakeSize?: number; encrypted?: boolean } = {}) {
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === 'string' ? enc.encode(content) : content
    const data = opts.deflate ? await deflateRaw(raw) : raw
    const nm = enc.encode(name)
    const usize = opts.fakeSize ?? raw.length
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, opts.encrypted ? 1 : 0, true); lh.setUint16(8, opts.deflate ? 8 : 0, true)
    lh.setUint32(18, data.length, true); lh.setUint32(22, usize, true); lh.setUint16(26, nm.length, true)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(8, opts.encrypted ? 1 : 0, true); ch.setUint16(10, opts.deflate ? 8 : 0, true)
    ch.setUint32(20, data.length, true); ch.setUint32(24, usize, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, offset, true)
    const local = new Uint8Array([...new Uint8Array(lh.buffer), ...nm, ...data])
    locals.push(local); centrals.push(new Uint8Array([...new Uint8Array(ch.buffer), ...nm])); offset += local.length
  }
  const cd = centrals.reduce((a, b) => new Uint8Array([...a, ...b]), new Uint8Array())
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, centrals.length, true); end.setUint16(10, centrals.length, true)
  end.setUint32(12, cd.length, true); end.setUint32(16, offset, true)
  return new Uint8Array([...locals.flatMap((l) => [...l]), ...cd, ...new Uint8Array(end.buffer)])
}
const WB = '<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>'
const RELS = '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>'
const sheetXml = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`

describe('CSV', () => {
  it('detecta ; e lê aspas, aspas duplicadas e quebra de linha dentro de aspas', () => {
    expect(parseCsv('categoria;produto;preco\r\nPizzas;"Calabresa ""especial""";"45,90"\nBebidas;"Suco\nnatural";8\n'))
      .toEqual([['categoria', 'produto', 'preco'], ['Pizzas', 'Calabresa "especial"', '45,90'], ['Bebidas', 'Suco\nnatural', '8']])
  })
  it('detecta vírgula e tabulação', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']])
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('UTF-8 com BOM e Windows-1252 (CSV do Excel brasileiro)', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('Açaí')]))).toBe('Açaí')
    expect(decodeText(new Uint8Array([0x41, 0xe7, 0x61, 0xed]))).toBe('Açaí')
  })
  it('remove caracteres de controle e limita o tamanho da célula', () => {
    const [[a, b]] = parseCsv(`x\u0007y;${'z'.repeat(5000)}`)
    expect(a).toBe('x y'); expect(b.length).toBe(2000)
  })
  it('modelo para baixar só tem o cabeçalho (sem produtos de exemplo)', () => {
    expect(parseCsv(TEMPLATE_CSV.slice(1))).toEqual([['categoria', 'produto', 'descricao', 'preco']])
  })
})

describe('Excel (.xlsx)', () => {
  it('lê o arquivo real do openpyxl: aba visível, texto, número, linha vazia; fórmula não é executada', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('./__fixtures__/cardapio.xlsx', import.meta.url)))
    const s = await readSpreadsheet('Cardápio.XLSX', bytes)
    expect(s.kind).toBe('xlsx')
    expect(s.rows[0]).toEqual(['Categoria', 'Produto', 'Descrição', 'Preço (R$)'])
    expect(s.rows[1]).toEqual(['Pizzas', 'Calabresa', 'Molho, mussarela & calabresa <fina>', 45.9])
    expect(s.rows[2]).toEqual(['Pizzas', 'Margherita', '', '52,50'])
    expect(s.rows[3]).toEqual([])
    expect(s.rows[4]).toEqual(['Bebidas', 'Refrigerante 2L', 'Garrafa', '']) // =10+2 sem valor salvo: fica vazio
    expect(s.rows[5]).toEqual(['Bebidas', 'Água', 'Sem gás', 4.5])
  })
  it('strings compartilhadas, texto com formatação, entidades e resultado salvo de fórmula', async () => {
    const bytes = await zip({
      'xl/workbook.xml': WB, 'xl/_rels/workbook.xml.rels': RELS,
      'xl/sharedStrings.xml': '<sst><si><t>Pão &amp; Cia</t></si><si><r><t>Mo</t></r><r><rPr><b/></rPr><t>usse</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': sheetXml('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>'
        + '<row r="3"><c r="B3"><f>A1*2</f><v>19.9</v></c><c r="D3" t="str"><f>CONCAT("a")</f><v>a</v></c><c r="E3" t="b"><v>1</v></c><c r="F3" t="e"><v>#N/A</v></c></row>'),
    }, { deflate: true })
    expect(await parseXlsx(bytes)).toEqual([['Pão & Cia', '', 'Mousse'], [], ['', 19.9, '', 'a', 'sim', '']])
  })
  it('recusa DOCTYPE/entidades (XML malicioso)', async () => {
    const bytes = await zip({ 'xl/workbook.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]>' + WB, 'xl/_rels/workbook.xml.rels': RELS,
      'xl/worksheets/sheet1.xml': sheetXml('') })
    await expect(parseXlsx(bytes)).rejects.toThrow(SheetError)
  })
  it('recusa "zip bomb" (tamanho declarado acima do limite)', async () => {
    const bytes = await zip({ 'xl/workbook.xml': WB, 'xl/_rels/workbook.xml.rels': RELS, 'xl/worksheets/sheet1.xml': sheetXml('') },
      { deflate: true, fakeSize: 200 * 1024 * 1024 })
    await expect(parseXlsx(bytes)).rejects.toThrow(/grande demais/)
  })
  it('recusa descompressão maior que o declarado', async () => {
    const big = 'a'.repeat(100_000)
    const bytes = await zip({ 'xl/workbook.xml': WB, 'xl/_rels/workbook.xml.rels': RELS, 'xl/worksheets/sheet1.xml': big },
      { deflate: true, fakeSize: 10 })
    await expect(parseXlsx(bytes)).rejects.toThrow(/grande demais/)
  })
  it('recusa planilha com senha e ZIP corrompido', async () => {
    const enc1 = await zip({ 'xl/workbook.xml': WB }, { encrypted: true })
    await expect(parseXlsx(enc1)).rejects.toThrow(/senha/)
    await expect(parseXlsx(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow(SheetError)
  })
})

describe('readSpreadsheet', () => {
  const csv = (s: string) => enc.encode(s)
  it('confere extensão, conteúdo real e tamanho', async () => {
    await expect(readSpreadsheet('menu.pdf', csv('x'))).rejects.toThrow(/CSV ou Excel/)
    await expect(readSpreadsheet('menu.xls', csv('x'))).rejects.toThrow(/xlsx/)
    await expect(readSpreadsheet('menu.xlsx', csv('a;b'))).rejects.toThrow(/não é um Excel/)
    await expect(readSpreadsheet('menu.csv', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).rejects.toThrow(/não é um CSV/)
    await expect(readSpreadsheet('menu.csv', new Uint8Array([0x61, 0, 0x62]))).rejects.toThrow(/não é um CSV/)
    await expect(readSpreadsheet('menu.csv', new Uint8Array(5 * 1024 * 1024 + 1).fill(0x61))).rejects.toThrow(/5 MB/)
    await expect(readSpreadsheet('menu.csv', new Uint8Array())).rejects.toThrow(/vazio/)
    await expect(readSpreadsheet('menu.csv', csv(';;\n;;\n'))).rejects.toThrow(/dados/)
  })
  it('recusa mais de 1.000 linhas de produtos', async () => {
    await expect(readSpreadsheet('m.csv', csv('produto;preco\n' + 'x;1\n'.repeat(1001)))).rejects.toThrow(/1.000/)
    expect((await readSpreadsheet('m.csv', csv('produto;preco\n' + 'x;1\n'.repeat(1000)))).rows.length).toBe(1001)
  })
})

describe('colunas', () => {
  it('reconhece cabeçalhos comuns (com acento, maiúsculas e "R$")', () => {
    expect(guessColumns(['Categoria', 'Produto', 'Descrição', 'Preço (R$)'])).toEqual({ category: 0, name: 1, description: 2, price: 3 })
    expect(guessColumns(['Item', 'Valor'])).toEqual({ name: 0, price: 1, category: -1, description: -1 })
    expect(guessColumns(['Seção', 'Nome', 'Ingredientes', 'Preço unitário'])).toEqual({ category: 0, name: 1, description: 2, price: 3 })
  })
  it('sem cabeçalho reconhecível não chuta', () => {
    expect(guessColumns(['Pizzas', 'Calabresa', '45,90'])).toEqual({ name: -1, category: -1, description: -1, price: -1 })
  })
  it('monta as linhas para o servidor, sem linhas vazias, mantendo números como número', () => {
    expect(buildRows([['Produto', 'Preço'], ['Calabresa', 45.9], ['', ''], ['Suco', '8,00']], { name: 0, price: 1, category: -1, description: -1 }, true))
      .toEqual([{ name: 'Calabresa', price: 45.9, category: '', description: '' }, { name: 'Suco', price: '8,00', category: '', description: '' }])
  })
})
