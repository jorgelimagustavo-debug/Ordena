import { describe, expect, it } from 'vitest'
import { phoneMask, slugify } from './format'
import { whatsappUrl } from './whatsapp'
import { parseEngineError } from './errors'

describe('format', () => {
  it('slugify remove acentos e símbolos', () => {
    expect(slugify('Pizzaria São João & Cia!')).toBe('pizzaria-sao-joao-cia')
  })
  it('phoneMask formata celular', () => {
    expect(phoneMask('41999991234')).toBe('(41) 99999-1234')
  })
  it('whatsappUrl codifica mensagem', () => {
    expect(whatsappUrl('+55 (41) 99999-0000', 'Olá #1')).toBe('https://wa.me/5541999990000?text=Ol%C3%A1%20%231')
  })
  it('whatsappUrl adiciona o código do Brasil quando falta', () => {
    expect(whatsappUrl('(41) 99999-0000', 'x')).toBe('https://wa.me/5541999990000?text=x')
    expect(whatsappUrl('41 3333-4444', 'x')).toBe('https://wa.me/554133334444?text=x')
    expect(whatsappUrl('041999990000', 'x')).toBe('https://wa.me/5541999990000?text=x')
  })
})

describe('parseEngineError', () => {
  it('reconhece limite atingido', () => {
    const e = parseEngineError({ code: 'P0402', message: 'Limite atingido', hint: 'Faça upgrade',
      details: '{"code":"limit_reached","limit":"max_products","current":80,"max":80,"suggested_plan":"PRO"}' })
    expect(e.kind).toBe('limit_reached')
    if (e.kind === 'limit_reached') { expect(e.max).toBe(80); expect(e.suggestedPlan).toBe('PRO') }
  })
  it('reconhece recurso bloqueado', () => {
    expect(parseEngineError({ code: 'P0403', message: 'x', details: '{"code":"feature_locked","feature":"crm"}' }).kind).toBe('feature_locked')
  })
  it('traduz bloqueio de RLS', () => {
    const e = parseEngineError({ code: '42501', message: 'new row violates row-level security policy' })
    expect(e.message).toMatch(/não permitida/)
  })
})
