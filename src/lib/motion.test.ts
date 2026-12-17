import { afterEach, describe, expect, it, vi } from 'vitest'
import { DURATION, EASE_ORDENA, dialogIn, drawerIn, fade, pop, rise, sheetOrDialog, sheetUp, stagger } from './motion'

afterEach(() => { vi.unstubAllGlobals() })

describe('presets de movimento', () => {
  it('usam os tokens do CSS (--ease-ordena, --duration-*)', () => {
    expect(EASE_ORDENA).toEqual([0.2, 0, 0, 1])
    expect(DURATION).toEqual({ fast: 0.12, base: 0.2 })
    expect(pop.transition.duration).toBe(0.12)
    for (const p of [fade, sheetUp, dialogIn, drawerIn, rise]) expect(p.transition.duration).toBe(0.2)
  })
  it('são curtos: nenhum passa de 200 ms', () => {
    for (const p of [fade, sheetUp, dialogIn, drawerIn, pop, rise]) expect(p.transition.duration).toBeLessThanOrEqual(0.2)
  })
  it('terminam no estado natural do elemento (nada fica deslocado ou transparente)', () => {
    expect(fade.animate).toEqual({ opacity: 1 })
    expect(sheetUp.animate).toEqual({ y: 0, opacity: 1 })
    expect(dialogIn.animate).toEqual({ scale: 1, opacity: 1 })
    expect(drawerIn.animate).toEqual({ x: 0 })
    expect(pop.animate).toEqual({ y: 0, scale: 1, opacity: 1 })
    expect(rise.animate).toEqual({ y: 0, opacity: 1 })
  })
  it('folha no celular, diálogo a partir de 40rem', () => {
    vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === '(min-width: 40rem)' }) })
    expect(sheetOrDialog()).toBe(dialogIn)
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
    expect(sheetOrDialog()).toBe(sheetUp)
  })
  it('sem window (render no servidor/teste) usa a folha', () => {
    expect(sheetOrDialog()).toBe(sheetUp)
  })
  it('escalonamento de lista tem teto (lista longa não demora a aparecer)', () => {
    expect(stagger(0).transition.delay).toBe(0)
    expect(stagger(2).transition.delay).toBeCloseTo(0.06)
    expect(stagger(50).transition.delay).toBeCloseTo(0.18)
  })
})
