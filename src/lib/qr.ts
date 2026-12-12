// Gerador de QR Code próprio (ISO/IEC 18004), sem dependência externa.
// Escopo deliberadamente pequeno: modo byte (UTF-8), correção de erro nível M (~15%), versões 1 a 40.
// Módulo puro: nada aqui acessa rede, banco ou DOM. Coberto por testes contra matrizes de referência.

/** Matriz de módulos: true = escuro. matrix[linha][coluna]. */
export type QrMatrix = boolean[][]

// Tabelas do padrão para o nível M (índice = versão; posição 0 não usada).
const ECC_PER_BLOCK_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28]
const BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49]
const ECL_BITS_M = 0 // L=1, M=0, Q=3, H=2

/** Estrutura de blocos no nível M: quantidade de blocos e bytes de correção por bloco. */
export function eccLayout(ver: number): { blocks: number; eccPerBlock: number } {
  return { blocks: BLOCKS_M[ver], eccPerBlock: ECC_PER_BLOCK_M[ver] }
}

/** Módulos disponíveis para dados+correção (sem padrões fixos) numa versão. */
export function rawDataModules(ver: number): number {
  let r = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2
    r -= (25 * n - 10) * n - 55
    if (ver >= 7) r -= 36
  }
  return r
}

/** Bytes de dados (sem correção) que cabem na versão, nível M. */
export function dataCodewords(ver: number): number {
  return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK_M[ver] * BLOCKS_M[ver]
}

/** Capacidade em bytes no modo byte (descontando modo e contador). */
export function byteCapacity(ver: number): number {
  return Math.floor((dataCodewords(ver) * 8 - 4 - (ver < 10 ? 8 : 16)) / 8)
}

// ---- Reed-Solomon em GF(256), polinômio 0x11D -----------------------------------------------
function gfMul(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z & 0xff
}

export function rsDivisor(degree: number): number[] {
  const r = new Array<number>(degree).fill(0)
  r[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = gfMul(r[j], root)
      if (j + 1 < r.length) r[j] ^= r[j + 1]
    }
    root = gfMul(root, 0x02)
  }
  return r
}

export function rsRemainder(data: number[], divisor: number[]): number[] {
  const r = new Array<number>(divisor.length).fill(0)
  for (const b of data) {
    const f = b ^ (r.shift() as number)
    r.push(0)
    divisor.forEach((c, i) => { r[i] ^= gfMul(c, f) })
  }
  return r
}

// ---- Codificação dos dados ---------------------------------------------------------------------
function utf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text))
}

/** Menor versão (1..40) que comporta os bytes no nível M. Erro se não couber. */
export function chooseVersion(byteLen: number, minVersion = 1): number {
  for (let v = Math.max(1, minVersion); v <= 40; v++) if (byteLen <= byteCapacity(v)) return v
  throw new RangeError('Texto longo demais para um QR Code')
}

/** Bytes de dados com modo, contador, terminador e preenchimento (0xEC/0x11). */
export function encodeData(bytes: number[], ver: number): number[] {
  const bits: number[] = []
  const put = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1) }
  put(0b0100, 4)
  put(bytes.length, ver < 10 ? 8 : 16)
  bytes.forEach((b) => put(b, 8))
  const cap = dataCodewords(ver) * 8
  if (bits.length > cap) throw new RangeError('Dados não cabem na versão')
  put(0, Math.min(4, cap - bits.length))
  put(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8)
  const out: number[] = []
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))
  return out
}

/** Divide em blocos, calcula a correção de cada um e intercala (sequência final de codewords). */
export function addEccAndInterleave(data: number[], ver: number): number[] {
  const numBlocks = BLOCKS_M[ver]
  const eccLen = ECC_PER_BLOCK_M[ver]
  const raw = Math.floor(rawDataModules(ver) / 8)
  const numShort = numBlocks - (raw % numBlocks)
  const shortLen = Math.floor(raw / numBlocks)
  const div = rsDivisor(eccLen)
  const blocks: number[][] = []
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1))
    k += dat.length
    const ecc = rsRemainder(dat, div)
    if (i < numShort) dat.push(0)
    blocks.push(dat.concat(ecc))
  }
  const out: number[] = []
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= numShort) out.push(b[i]) })
  }
  return out
}

// ---- Matriz -------------------------------------------------------------------------------------
export function alignmentPositions(ver: number): number[] {
  if (ver === 1) return []
  const n = Math.floor(ver / 7) + 2
  const size = ver * 4 + 17
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2
  const r = [6]
  for (let pos = size - 7; r.length < n; pos -= step) r.splice(1, 0, pos)
  return r
}

/** 15 bits de formato (nível M + máscara), já com BCH e a máscara 0x5412. */
export function formatBits(mask: number): number {
  const data = (ECL_BITS_M << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

/** 18 bits de versão (a partir da versão 7), com BCH. */
export function versionBits(ver: number): number {
  let rem = ver
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (ver << 12) | rem
}

const bit = (x: number, i: number) => ((x >>> i) & 1) !== 0

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

class Builder {
  readonly size: number
  readonly m: boolean[][]
  readonly fn: boolean[][]
  readonly ver: number
  constructor(ver: number) {
    this.ver = ver
    this.size = ver * 4 + 17
    this.m = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false))
    this.fn = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false))
  }
  set(x: number, y: number, dark: boolean) { this.m[y][x] = dark; this.fn[y][x] = true }

  functionPatterns() {
    const s = this.size
    for (let i = 0; i < s; i++) { this.set(6, i, i % 2 === 0); this.set(i, 6, i % 2 === 0) }
    for (const [cx, cy] of [[3, 3], [s - 4, 3], [3, s - 4]]) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy)); const x = cx + dx; const y = cy + dy
        if (x >= 0 && x < s && y >= 0 && y < s) this.set(x, y, d !== 2 && d !== 4)
      }
    }
    const al = alignmentPositions(this.ver); const n = al.length
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }
    this.format(0) // reserva a área; reescrito depois com a máscara escolhida
    if (this.ver >= 7) {
      const v = versionBits(this.ver)
      for (let i = 0; i < 18; i++) {
        const a = s - 11 + (i % 3); const b = Math.floor(i / 3)
        this.set(a, b, bit(v, i)); this.set(b, a, bit(v, i))
      }
    }
  }

  format(mask: number) {
    const f = formatBits(mask); const s = this.size
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(f, i))
    this.set(8, 7, bit(f, 6)); this.set(8, 8, bit(f, 7)); this.set(7, 8, bit(f, 8))
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(f, i))
    for (let i = 0; i < 8; i++) this.set(s - 1 - i, 8, bit(f, i))
    for (let i = 8; i < 15; i++) this.set(8, s - 15 + i, bit(f, i))
    this.set(8, s - 8, true) // módulo escuro fixo
  }

  codewords(data: number[]) {
    const s = this.size; let i = 0
    for (let right = s - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5
      for (let vert = 0; vert < s; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j; const up = ((right + 1) & 2) === 0; const y = up ? s - 1 - vert : vert
        if (!this.fn[y][x] && i < data.length * 8) { this.m[y][x] = bit(data[i >>> 3], 7 - (i & 7)); i++ }
      }
    }
  }

  applyMask(mask: number) {
    const f = MASKS[mask]
    for (let y = 0; y < this.size; y++) for (let x = 0; x < this.size; x++) if (!this.fn[y][x] && f(x, y)) this.m[y][x] = !this.m[y][x]
  }
}

/** Pontuação de penalidade do padrão (regras 1 a 4); a máscara escolhida é a de menor pontuação. */
export function penalty(m: QrMatrix): number {
  const s = m.length; let score = 0
  const lines: boolean[][] = []
  for (let i = 0; i < s; i++) { lines.push(m[i]); lines.push(m.map((row) => row[i])) }
  const pat1 = [true, false, true, true, true, false, true, false, false, false, false]
  const pat2 = [false, false, false, false, true, false, true, true, true, false, true]
  for (const line of lines) {
    for (let i = 0, run = 1; i < s; i++, run++) {
      if (i === s - 1 || line[i] !== line[i + 1]) { if (run >= 5) score += 3 + (run - 5); run = 0 }
    }
    for (let i = 0; i + 11 <= s; i++) {
      if (pat1.every((v, k) => line[i + k] === v) || pat2.every((v, k) => line[i + k] === v)) score += 40
    }
  }
  for (let y = 0; y < s - 1; y++) for (let x = 0; x < s - 1; x++) {
    const c = m[y][x]
    if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3
  }
  const dark = m.reduce((a, row) => a + row.filter(Boolean).length, 0)
  score += Math.floor(Math.abs(dark * 100 / (s * s) - 50) / 5) * 10
  return score
}

export interface QrOptions { /** força a máscara (0..7); sem valor, escolhe a de menor penalidade */ mask?: number; minVersion?: number }
export interface QrCode { version: number; mask: number; size: number; matrix: QrMatrix }

/** Gera o QR Code (nível M, modo byte) para o texto. */
export function makeQr(text: string, opt: QrOptions = {}): QrCode {
  const bytes = utf8(text)
  const ver = chooseVersion(bytes.length, opt.minVersion)
  const all = addEccAndInterleave(encodeData(bytes, ver), ver)
  const base = new Builder(ver)
  base.functionPatterns()
  base.codewords(all)
  const build = (mask: number) => {
    const b = new Builder(ver)
    b.m.forEach((row, y) => row.forEach((_, x) => { b.m[y][x] = base.m[y][x]; b.fn[y][x] = base.fn[y][x] }))
    b.applyMask(mask); b.format(mask)
    return b
  }
  let mask = opt.mask ?? -1
  if (mask < 0 || mask > 7) {
    let best = Infinity
    for (let k = 0; k < 8; k++) { const p = penalty(build(k).m); if (p < best) { best = p; mask = k } }
  }
  const b = build(mask)
  return { version: ver, mask, size: b.size, matrix: b.m }
}

/** SVG do QR (com margem de silêncio de 4 módulos), dimensionado pelo CSS de quem usa. */
export function qrSvg(text: string, opt: QrOptions & { title?: string } = {}): string {
  const { matrix, size } = makeQr(text, opt)
  const q = 4; const total = size + q * 2
  let d = ''
  matrix.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue
      let w = 1
      while (x + w < size && row[x + w]) w++
      d += `M${x + q} ${y + q}h${w}v1h-${w}z`
      x += w - 1
    }
  })
  const title = opt.title ? `<title>${opt.title.replace(/[&<>"']/g, '')}</title>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img">${title}` +
    `<rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}
