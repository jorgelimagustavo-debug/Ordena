import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from './contrast'

// Lê os tokens reais de src/index.css: se alguém mudar uma cor e quebrar o contraste, este teste falha.
const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const token = (name: string) => {
  const m = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`))
  if (!m) throw new Error(`token --color-${name} não encontrado (ou não está em hexadecimal)`)
  return m[1]
}

describe('contrastRatio', () => {
  it('confere com os valores de referência da WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5)
    expect(contrastRatio('#ffffff', '#ea580c')).toBeCloseTo(3.56, 2)
  })
  it('recusa cor inválida', () => expect(() => contrastRatio('laranja', '#fff')).toThrow())
})

describe('tema noturno (home pública e descoberta)', () => {
  const backgrounds = ['night-950', 'night-900', 'night-800']
  it.each(backgrounds)('texto legível (AA, 4,5:1) sobre %s', (bg) => {
    for (const fg of ['night-text', 'night-soft', 'night-muted', 'brand-400', 'brand-500', 'success-400']) {
      expect(contrastRatio(token(fg), token(bg)), `${fg} sobre ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it.each(backgrounds)('borda de campo e foco ≥ 3:1 sobre %s', (bg) => {
    expect(contrastRatio(token('night-line-strong'), token(bg))).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(token('brand-600'), token(bg))).toBeGreaterThanOrEqual(3)
  })
  it('texto do chip (night-700) continua AA', () => {
    for (const fg of ['night-text', 'night-soft', 'night-muted', 'brand-500']) {
      expect(contrastRatio(token(fg), token('night-700')), fg).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('CTA laranja: branco só como texto grande (≥ 3:1); grafite passa AA em qualquer tamanho', () => {
    expect(contrastRatio('#ffffff', token('brand-600'))).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(token('ink'), token('brand-600'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('tema claro (referência)', () => {
  it('ink sobre papel e linha forte sobre branco', () => {
    expect(contrastRatio(token('ink'), token('paper'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('line-strong'), '#ffffff')).toBeGreaterThanOrEqual(3)
  })
})
