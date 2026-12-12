import { describe, expect, it } from 'vitest'
import { isActiveUntil, isPaused, isSoldOutToday, PAUSE_OPTIONS, pauseUntilLabel, storePausedNote } from './availability'

const NOW = Date.parse('2026-12-12T15:00:00Z')

describe('pausa e esgotado hoje', () => {
  it('ativo só enquanto agora < fim (mesma regra do banco)', () => {
    expect(isActiveUntil(null, NOW)).toBe(false)
    expect(isActiveUntil(undefined, NOW)).toBe(false)
    expect(isActiveUntil('', NOW)).toBe(false)
    expect(isActiveUntil('2026-12-12T15:30:00+00:00', NOW)).toBe(true)
    expect(isActiveUntil('2026-12-12T15:00:00+00:00', NOW)).toBe(false)
    expect(isActiveUntil('2026-12-12T14:59:00+00:00', NOW)).toBe(false)
    expect(isPaused('infinity', NOW)).toBe(true)
    expect(isSoldOutToday('lixo', NOW)).toBe(false)
  })
  it('rótulo do painel', () => {
    expect(pauseUntilLabel(null, NOW)).toBeNull()
    expect(pauseUntilLabel('infinity', NOW)).toBe('até você retomar')
    expect(pauseUntilLabel('2026-12-12T15:30:00+00:00', NOW)).toMatch(/^até \d{2}:\d{2}$/)
    expect(pauseUntilLabel('2026-12-12T14:00:00+00:00', NOW)).toBeNull()
  })
  it('aviso da vitrine não inventa previsão', () => {
    expect(storePausedNote(null)).toBe('A loja pausou os pedidos por alguns instantes.')
    expect(storePausedNote('infinity')).toBe('A loja pausou os pedidos por alguns instantes.')
    expect(storePausedNote('2026-12-12T15:30:00+00:00')).toMatch(/volta a receber às \d{2}:\d{2}\.$/)
  })
  it('opções de pausa dentro do limite do servidor (até 720 min)', () => {
    expect(PAUSE_OPTIONS.every((o) => o.minutes === null || (o.minutes > 0 && o.minutes <= 720))).toBe(true)
    expect(PAUSE_OPTIONS.at(-1)).toEqual({ minutes: null, label: 'Até eu retomar' })
  })
})
