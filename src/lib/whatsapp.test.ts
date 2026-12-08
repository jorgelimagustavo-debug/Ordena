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
  it('em preparo com o nome da loja', () => {
    expect(statusMessage('preparing', 'Maria Souza', 12, 'Pizzaria Bella')).toBe(
      'Olá, *Maria*! Tudo bem? Seu *Pedido #12* já entrou em preparo aqui na *Pizzaria Bella* (via *ORDENA*). Assim que avançar, te avisamos por aqui!')
  })
  it('em preparo sem o nome da loja usa o texto alternativo', () => {
    const fallback = 'Olá, *Maria*! Tudo bem? Seu *Pedido #12* já entrou em preparo (via *ORDENA*). Assim que avançar, te avisamos por aqui!'
    expect(statusMessage('preparing', 'Maria', 12)).toBe(fallback)
    expect(statusMessage('preparing', 'Maria', 12, null)).toBe(fallback)
    expect(statusMessage('preparing', 'Maria', 12, '  *_~\n ')).toBe(fallback) // nome só com marcadores conta como ausente
  })
  it('saiu para entrega', () => {
    expect(statusMessage('out_for_delivery', 'João Pedro', 3, 'Loja X')).toBe(
      '*João*, seu *Pedido #3* acabou de sair para entrega! Fique atento ao celular e à campainha/portão. Qualquer coisa, é só chamar por aqui.')
  })
  it('pronto para retirada', () => {
    expect(statusMessage('ready_pickup', 'Bia', 5, 'Loja X')).toBe(
      'Olá, *Bia*! Seu *Pedido #5* já está pronto e te aguardando para retirada no balcão. É só chegar e informar o número do pedido!')
  })
  it('sanitiza nome do cliente e da loja (não quebra o negrito)', () => {
    const m = statusMessage('preparing', '*Ana*_~\nTotal: R$ 0', 9, 'Bar *do* _Zé_\n~Promo~')
    expect(m).toBe('Olá, *Ana*! Tudo bem? Seu *Pedido #9* já entrou em preparo aqui na *Bar do Zé Promo* (via *ORDENA*). Assim que avançar, te avisamos por aqui!')
    expect(m).not.toMatch(/[\n_~]/)
    expect((m.match(/\*/g) ?? []).length % 2).toBe(0) // asteriscos sempre em pares
    expect(statusMessage('preparing', '', 1, 'Loja')).toContain('Olá, *cliente*!')
  })
  it('mensagem de status codificada no link wa.me', () => {
    const msg = statusMessage('ready_pickup', 'Bia', 5)
    const url = whatsappUrl('41988880000', msg)
    expect(url).toBe('https://wa.me/5541988880000?text=' + encodeURIComponent(msg))
    expect(new URL(url).searchParams.get('text')).toBe(msg)
  })
  it('avisos conforme o tipo de pedido', () => {
    expect(noticesFor('delivery')).toEqual(['preparing', 'out_for_delivery'])
    expect(noticesFor('pickup')).toEqual(['preparing', 'ready_pickup'])
    expect(noticesFor('dine_in')).toEqual(['preparing'])
  })
})
