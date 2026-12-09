import { describe, expect, it } from 'vitest'
import { buildWelcomeMessage, describeHours, fmtTime, joinPt, welcomeSourceHash, type WelcomeSource } from './welcome'

const base: WelcomeSource = {
  name: 'Pizzaria do João', link: 'https://ordenaapp.com.br/pizzaria-do-joao', segment: 'pizzaria',
  opening_hours: {
    tue: [['18:00', '23:00']], wed: [['18:00', '23:00']], thu: [['18:00', '23:00']], fri: [['18:00', '23:30']],
    sat: [['11:00', '14:00'], ['18:00', '23:30']], sun: [['18:00', '23:30']],
  },
  accepts_delivery: true, accepts_pickup: true, zones: ['Centro', 'Batel', 'Água Verde'], pickup_address: 'Rua XV, 100, Centro',
}

describe('boas-vindas: horários', () => {
  it('formata horas', () => {
    expect(fmtTime('18:00')).toBe('18h')
    expect(fmtTime('09:30')).toBe('9h30')
    expect(fmtTime('x')).toBe('')
  })
  it('junta em português', () => {
    expect(joinPt(['a'])).toBe('a')
    expect(joinPt(['a', 'b'])).toBe('a e b')
    expect(joinPt(['a', 'b', 'c'])).toBe('a, b e c')
  })
  it('agrupa dias seguidos com o mesmo horário e lista os fechados', () => {
    expect(describeHours(base.opening_hours)).toEqual({
      open: ['Terça a quinta: 18h às 23h', 'Sexta: 18h às 23h30', 'Sábado: 11h às 14h e 18h às 23h30', 'Domingo: 18h às 23h30'],
      closed: ['Segunda'],
    })
  })
  it('dois dias seguidos usam "e"', () => {
    expect(describeHours({ sat: [['10:00', '22:00']], sun: [['10:00', '22:00']] }).open).toEqual(['Sábado e domingo: 10h às 22h'])
  })
  it('vários dias fechados', () => {
    expect(describeHours({ fri: [['18:00', '23:00']] }).closed).toEqual(['Segunda, terça, quarta, quinta, sábado e domingo'])
  })
  it('sem horários cadastrados não afirma nada', () => {
    expect(describeHours({})).toEqual({ open: [], closed: [] })
    expect(describeHours(null)).toEqual({ open: [], closed: [] })
  })
  it('ignora faixas inválidas', () => {
    expect(describeHours({ mon: [['', '']] as [string, string][], tue: [['18:00', '22:00']] }).open).toEqual(['Terça: 18h às 22h'])
  })
})

describe('boas-vindas: mensagem', () => {
  const msg = buildWelcomeMessage(base)
  it('segue o modelo com os dados da loja', () => {
    expect(msg.split('\n')[0]).toBe('🍕 *OLÁ! SEJA MUITO BEM-VINDO(A)!*')
    expect(msg).toContain('*Pizzaria do João* tem o prazer de receber você! ❤️')
    expect(msg).toContain('🔗 https://ordenaapp.com.br/pizzaria-do-joao')
    expect(msg).toContain('⏰ *HORÁRIOS DE FUNCIONAMENTO*\nTerça a quinta: 18h às 23h\n')
    expect(msg).toContain('🔴 *DIAS DE FECHAMENTO*\nSegunda\n')
    expect(msg).toContain('🛵 *ENTREGAS E RETIRADAS*\nEntregamos em: Centro, Batel e Água Verde.\nRetirada no local: Rua XV, 100, Centro.\nEntregas e retiradas durante o horário de funcionamento.')
    expect(msg).toContain('📝 Quer fazer alguma alteração na sua pizza?')
    expect(msg).toContain('💬 Precisa de ajuda?')
    expect(msg).toContain('❤️ *Pizzaria do João* agradece sua preferência!')
    expect(msg.endsWith('_Pedidos com tecnologia ORDENA._')).toBe(true)
  })
  it('sem horários: omite horários e dias de fechamento', () => {
    const m = buildWelcomeMessage({ ...base, opening_hours: {} })
    expect(m).not.toContain('HORÁRIOS')
    expect(m).not.toContain('FECHAMENTO')
    expect(m).not.toContain('durante o horário')
  })
  it('só entrega, sem regiões', () => {
    const m = buildWelcomeMessage({ ...base, accepts_pickup: false, zones: [] })
    expect(m).toContain('🛵 *ENTREGAS*\nFazemos entregas.\nEntregas durante o horário de funcionamento.')
    expect(m).not.toContain('Retirada')
  })
  it('só retirada, sem endereço', () => {
    const m = buildWelcomeMessage({ ...base, accepts_delivery: false, pickup_address: null })
    expect(m).toContain('🛵 *RETIRADAS*\nRetirada no local.')
    expect(m).not.toContain('Entregamos')
  })
  it('sem entrega nem retirada: omite a seção', () => {
    expect(buildWelcomeMessage({ ...base, accepts_delivery: false, accepts_pickup: false })).not.toContain('🛵')
  })
  it('segmento muda o emoji e a frase de personalização', () => {
    const m = buildWelcomeMessage({ ...base, segment: 'hamburgueria' })
    expect(m.startsWith('🍔')).toBe(true)
    expect(m).toContain('alteração no seu lanche?')
    const n = buildWelcomeMessage({ ...base, segment: null })
    expect(n.startsWith('🍽️')).toBe(true)
  })
  it('nome com marcadores do WhatsApp não quebra a formatação', () => {
    const m = buildWelcomeMessage({ ...base, name: '*Loja*_X_\nfalsa' })
    expect(m).toContain('*Loja X falsa* tem o prazer')
  })
})

describe('boas-vindas: impressão dos dados', () => {
  it('estável para os mesmos dados (ordem das regiões não importa)', () => {
    expect(welcomeSourceHash(base)).toBe(welcomeSourceHash({ ...base, zones: ['Batel', 'Água Verde', 'Centro'] }))
  })
  it('muda quando horários, link, entrega ou nome mudam', () => {
    const h = welcomeSourceHash(base)
    expect(welcomeSourceHash({ ...base, opening_hours: { ...base.opening_hours, mon: [['18:00', '22:00']] } })).not.toBe(h)
    expect(welcomeSourceHash({ ...base, link: 'https://ordenaapp.com.br/outra' })).not.toBe(h)
    expect(welcomeSourceHash({ ...base, accepts_pickup: false })).not.toBe(h)
    expect(welcomeSourceHash({ ...base, name: 'Outra' })).not.toBe(h)
  })
})
