import { describe, expect, it } from 'vitest'
import { isValidBrWhatsapp, isValidWhatsapp, noticesFor, statusMessage, waText, whatsappDigits, whatsappUrl } from './whatsapp'

describe('whatsapp: números', () => {
  it('só dígitos, com 55 quando falta', () => {
    expect(whatsappDigits('(41) 98888-0000')).toBe('5541988880000')
    expect(whatsappDigits('+55 41 3333-4444')).toBe('554133334444')
  })
  it('valida celular e fixo brasileiros', () => {
    expect(isValidBrWhatsapp('(41) 98888-0000')).toBe(true)
    expect(isValidBrWhatsapp('41 3333-4444')).toBe(true)
    expect(isValidBrWhatsapp('41 8888-80000')).toBe(false) // 11 dígitos sem o 9 de celular
    expect(isValidBrWhatsapp('(10) 98888-0000')).toBe(false)
    expect(isValidBrWhatsapp('12345')).toBe(false)
    expect(isValidBrWhatsapp('')).toBe(false)
  })
  it('aceita internacional só para link do cliente', () => {
    expect(isValidWhatsapp('+351 912 345 678')).toBe(true)
    expect(isValidWhatsapp('+1 555 123 4567')).toBe(false) // 11 dígitos: curto demais
    expect(isValidWhatsapp('5541988880000')).toBe(true)
    expect(isValidWhatsapp('551')).toBe(false)
  })
})

describe('whatsapp: mensagens', () => {
  it('encodeURIComponent em tudo que vai no link', () => {
    const url = whatsappUrl('41988880000', 'Pedido #7 & *Total*\nObs.: 50% off?=1')
    expect(url).toBe('https://wa.me/5541988880000?text=' + encodeURIComponent('Pedido #7 & *Total*\nObs.: 50% off?=1'))
    expect(url.split('?text=')[1]).not.toMatch(/[\s#&?=]/)
    expect(new URL(url).searchParams.get('text')).toBe('Pedido #7 & *Total*\nObs.: 50% off?=1')
  })
  it('remove formatação e quebras do texto do cliente', () => {
    expect(waText('  Ana *VIP*\n_x_ ~y~ `z` ')).toBe('Ana VIP x y z')
  })
  it('mensagens de status com o primeiro nome', () => {
    expect(statusMessage('preparing', 'Maria Souza', 12)).toBe('Olá, Maria! Seu pedido #12 já está em preparo.')
    expect(statusMessage('out_for_delivery', 'João', 3)).toBe('Olá, João! Seu pedido #3 saiu para entrega.')
    expect(statusMessage('ready_pickup', '*Bia*\nTotal: 0', 5)).toBe('Olá, Bia! Seu pedido #5 está pronto para retirada no balcão.')
    expect(statusMessage('preparing', '', 1)).toBe('Olá, cliente! Seu pedido #1 já está em preparo.')
  })
  it('avisos conforme o tipo de pedido', () => {
    expect(noticesFor('delivery')).toEqual(['preparing', 'out_for_delivery'])
    expect(noticesFor('pickup')).toEqual(['preparing', 'ready_pickup'])
    expect(noticesFor('dine_in')).toEqual(['preparing'])
  })
})
