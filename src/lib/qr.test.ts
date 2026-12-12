import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { alignmentPositions, byteCapacity, chooseVersion, dataCodewords, eccLayout, formatBits, makeQr, penalty, qrSvg, rawDataModules,
  rsDivisor, rsRemainder, versionBits, type QrMatrix } from './qr'

// ---- Leitor independente, só para os testes ---------------------------------------------------
// Refaz o caminho de volta sem usar o montador: lê o formato, acha a máscara, percorre o zigue-zague,
// desfaz a intercalação, confere a correção Reed-Solomon (síndromes zero) e decodifica o modo byte.
const EXP: number[] = []; const LOG: number[] = []
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d }
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0)

function functionMap(ver: number): boolean[][] {
  const s = ver * 4 + 17
  const f = Array.from({ length: s }, () => new Array<boolean>(s).fill(false))
  const mark = (x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < s && y < s) f[y][x] = true }
  mark(0, 0, 9, 9); mark(s - 8, 0, 8, 9); mark(0, s - 8, 9, 8) // localizadores + separadores + formato
  mark(6, 0, 1, s); mark(0, 6, s, 1) // sincronismo
  const al = alignmentPositions(ver)
  const inFinder = (x: number, y: number) => (x < 9 && y < 9) || (x > s - 9 && y < 9) || (x < 9 && y > s - 9)
  for (const ax of al) for (const ay of al) if (!inFinder(ax, ay)) mark(ax - 2, ay - 2, 5, 5)
  if (ver >= 7) { mark(s - 11, 0, 3, 6); mark(0, s - 11, 6, 3) }
  return f
}

const MASK = [(x: number, y: number) => (x + y) % 2 === 0, (_: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0, (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0, (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0]

function readQr(m: QrMatrix): { text: string; mask: number; ver: number } {
  const s = m.length; const ver = (s - 17) / 4
  let fmt = 0
  const a: [number, number][] = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]]
  a.forEach(([x, y], i) => { if (m[y][x]) fmt |= 1 << i })
  let fmt2 = 0
  for (let i = 0; i < 8; i++) if (m[8][s - 1 - i]) fmt2 |= 1 << i
  for (let i = 8; i < 15; i++) if (m[s - 15 + i][8]) fmt2 |= 1 << i
  if (fmt !== fmt2) throw new Error('cópias do formato diferentes')
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => formatBits(k) === fmt)
  if (mask === undefined) throw new Error('formato inválido (nível M esperado)')
  if (!m[s - 8][8]) throw new Error('módulo escuro ausente')
  const f = functionMap(ver)
  const bits: number[] = []
  for (let right = s - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const up = ((right + 1) & 2) === 0
    for (let v = 0; v < s; v++) for (let j = 0; j < 2; j++) {
      const x = right - j; const y = up ? s - 1 - v : v
      if (!f[y][x]) bits.push((m[y][x] !== MASK[mask](x, y)) ? 1 : 0)
    }
  }
  const raw = Math.floor(rawDataModules(ver) / 8)
  if (bits.length !== rawDataModules(ver)) throw new Error(`módulos de dados: ${bits.length}`)
  const cw = Array.from({ length: raw }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((acc, b) => (acc << 1) | b, 0))
  const { blocks: nb, eccPerBlock: ecc } = eccLayout(ver)
  const nShort = nb - (raw % nb); const shortData = Math.floor(raw / nb) - ecc
  const blocks: number[][] = Array.from({ length: nb }, () => [])
  let k = 0
  for (let i = 0; i < shortData + 1; i++) for (let j = 0; j < nb; j++) if (i < shortData || j >= nShort) blocks[j].push(cw[k++])
  for (let i = 0; i < ecc; i++) for (let j = 0; j < nb; j++) blocks[j].push(cw[k++])
  const data: number[] = []
  for (const b of blocks) {
    for (let r = 0; r < ecc; r++) { // síndromes: avaliar o bloco em alfa^r deve dar zero
      let acc = 0
      for (const c of b) acc = mul(acc, EXP[r]) ^ c
      if (acc !== 0) throw new Error('correção Reed-Solomon não confere')
    }
    data.push(...b.slice(0, b.length - ecc))
  }
  const db = data.flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (byte >>> i) & 1))
  let p = 0
  const take = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | db[p++]; return v }
  if (take(4) !== 0b0100) throw new Error('modo diferente de byte')
  const len = take(ver < 10 ? 8 : 16)
  const bytes = Array.from({ length: len }, () => take(8))
  return { text: new TextDecoder().decode(new Uint8Array(bytes)), mask, ver }
}

const matrixHash = (m: QrMatrix) => createHash('sha256').update(m.map((r) => r.map((v) => (v ? '1' : '0')).join('')).join('\n')).digest('hex')

// Matrizes de referência geradas por outra implementação (python-qrcode 8, nível M, modo byte, sem borda).
const REFERENCE: [string, number, number, string][] = [
  ['1234-4', 0, 1, '82de08090d9e6e965272e24f68fa32d94afd39fb41f57bbd3ff30956e70de85f'],
  ['1234-4', 5, 1, 'b44ffcc53ee5a98cda482dcfca010bb0db86432353591653b00ee8f4028587d9'],
  ['https://ordenaapp.com.br/app/saida-lote/minhas-entregas?conferir=1234-4', 0, 5, '4539cf028647c9d731bf46ebfc207e8c6f5e035c5c9825e3e7a3a458895b903c'],
  ['https://ordenaapp.com.br/app/saida-lote/minhas-entregas?conferir=1234-4', 5, 5, '3fe34e1882c07ae0ff954ade1a23e910bb99931ac469c39799145bdd97654919'],
  ['A'.repeat(100), 0, 6, '03522dcb958e097976f7ee3661b1d91a086be08dc0825522d5877c2e9b6f353c'],
  ['A'.repeat(100), 5, 6, '50bb433adf17e49dcc52fab853287f364d8c8351cf29190593283cb76f461c57'],
  ['Olá, pão de açúcar ✓', 0, 2, 'd277302869b3513e32378bd5e6df5221b566d0035474941cfd548c896436c56d'],
  ['Olá, pão de açúcar ✓', 5, 2, '0ef5fa4e61b442be804ba4628d0b68b3a76ceadb25aaed22177865973efa7615'],
  ['x'.repeat(300), 0, 13, 'a6c4c99a50e77d18b6ddfdcbd85fffbd3b4da81e4eabc96b030a3f559d2b7fbb'],
  ['x'.repeat(300), 5, 13, '7f9032829c49bb37a3892d610787b3c0fe01ada55c942c44dccf1cd5cdd1dfcd'],
  ['y'.repeat(1000), 0, 26, 'c4e8c93fe91b95c5d20cfe93fa541195f01f73d22ffe5f3f34102d46db13d344'],
  ['y'.repeat(1000), 5, 26, 'bc1782274a7fbd66c3dca3f1fade1326134e1617b8fc94aa2ea44008a5eeb26e'],
]

describe('QR: tabelas e blocos de construção', () => {
  it('capacidades do nível M batem com o padrão', () => {
    expect([1, 2, 5, 10, 20, 40].map(byteCapacity)).toEqual([14, 26, 84, 213, 666, 2331])
    expect([1, 7, 40].map(dataCodewords)).toEqual([16, 124, 2334])
    expect(rawDataModules(1)).toBe(208)
    expect(rawDataModules(40)).toBe(29648)
  })
  it('padrões de alinhamento nas posições do padrão', () => {
    expect(alignmentPositions(1)).toEqual([])
    expect(alignmentPositions(2)).toEqual([6, 18])
    expect(alignmentPositions(7)).toEqual([6, 22, 38])
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138])
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170])
  })
  it('bits de formato e de versão (BCH) conferem com valores conhecidos', () => {
    expect(formatBits(0)).toBe(0b101010000010010) // M, máscara 0
    expect(formatBits(5)).toBe(0b100000011001110) // M, máscara 5
    expect(formatBits(7)).toBe(0b100101010100000) // M, máscara 7
    expect(versionBits(7)).toBe(0x07c94)
    expect(versionBits(40)).toBe(0x28c69)
  })
  it('Reed-Solomon: exemplo do padrão (versão 1-M, "01234567")', () => {
    const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11]
    expect(rsRemainder(data, rsDivisor(10))).toEqual([0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55])
  })
  it('versão mínima que comporta o texto; texto grande demais é recusado', () => {
    expect(chooseVersion(14)).toBe(1)
    expect(chooseVersion(15)).toBe(2)
    expect(chooseVersion(2331)).toBe(40)
    expect(() => chooseVersion(2332)).toThrow(RangeError)
    expect(() => makeQr('z'.repeat(2332))).toThrow(RangeError)
  })
})

describe('QR: matriz idêntica à de outra implementação', () => {
  it.each(REFERENCE)('%s (máscara %i, versão %i)', (text, mask, ver, hash) => {
    const q = makeQr(text, { mask })
    expect(q.version).toBe(ver)
    expect(q.size).toBe(ver * 4 + 17)
    expect(matrixHash(q.matrix)).toBe(hash)
  })
})

describe('QR: leitura de volta', () => {
  const samples = ['1', '1234-4', 'https://ordenaapp.com.br/app/pizzaria-do-joao/minhas-entregas?conferir=98765-1', 'Pão & açaí <ok> "aspas" ✓🍕',
    ...[1, 2, 6, 7, 9, 10, 14, 26, 27, 40].map((v) => 'q'.repeat(byteCapacity(v)))]
  it.each(samples.map((s) => [s.length > 40 ? `${s.slice(0, 12)}… (${s.length})` : s, s]))('%s', (_label, text) => {
    const q = makeQr(text)
    const r = readQr(q.matrix)
    expect(r.text).toBe(text)
    expect(r.mask).toBe(q.mask)
    expect(r.ver).toBe(q.version)
  })
  it('todas as 8 máscaras leem igual', () => {
    for (let mask = 0; mask < 8; mask++) expect(readQr(makeQr('https://ordenaapp.com.br/x?conferir=7-5', { mask }).matrix).text).toBe('https://ordenaapp.com.br/x?conferir=7-5')
  })
  it('um módulo de dado trocado ainda é detectado pela correção (síndrome diferente de zero)', () => {
    const q = makeQr('1234-4', { mask: 0 })
    const m = q.matrix.map((r) => [...r])
    m[20][20] = !m[20][20] // canto inferior direito: área de dados
    expect(() => readQr(m)).toThrow('Reed-Solomon')
  })
})

describe('QR: escolha de máscara e SVG', () => {
  it('a máscara automática é a de menor penalidade', () => {
    const text = 'https://ordenaapp.com.br/app/saida/minhas-entregas?conferir=1234-4'
    const auto = makeQr(text)
    const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => penalty(makeQr(text, { mask: k }).matrix))
    expect(scores[auto.mask]).toBe(Math.min(...scores))
  })
  it('penalidade: tabuleiro alternado não pontua corridas nem blocos', () => {
    const board = Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_, x) => (x + y) % 2 === 0))
    expect(penalty(board)).toBe(0)
    const dark = Array.from({ length: 21 }, () => new Array<boolean>(21).fill(true))
    expect(penalty(dark)).toBe(42 * (3 + 16) + 400 * 3 + 100)
  })
  it('SVG: margem de 4 módulos, só caminho e retângulo, título sem marcação', () => {
    const svg = qrSvg('1234-4', { title: 'Código <1234-4>' })
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29"/)
    expect(svg).toContain('<title>Código 1234-4</title>')
    expect(svg).not.toMatch(/<script|on\w+=/)
    // cada trecho escuro do caminho corresponde a módulos escuros da matriz
    const m = makeQr('1234-4').matrix
    const dark = [...svg.matchAll(/M(\d+) (\d+)h(\d+)/g)].reduce((acc, [, , , w]) => acc + Number(w), 0)
    expect(dark).toBe(m.flat().filter(Boolean).length)
  })
})
