import { describe, expect, it } from 'vitest'
import {
  audienceOf, classify, classifyAll, contactable, daysUntilBirthday, DEFAULT_SETTINGS, duplicateGroups, highTicketThreshold,
  isBirthdayIn, messageVars, normalizePhone, parseSettings, periodRange, phoneKey, recoveryBucket, renderMessage, revenueBySegment,
  snapshot, toCsv, unknownVariables, validateSettings, type CrmCustomerRow,
} from './crm'

const NOW = Date.parse('2026-12-18T15:00:00Z')
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString()
let n = 0
const row = (o: Partial<CrmCustomerRow>): CrmCustomerRow => ({
  id: `c${++n}`, name: 'Ana Souza', phone: '5541999990000', email: null, birth_date: null, consent: true, tags: [],
  orders_count: 0, total_spent: 0, first_order_at: null, last_order_at: null, created_at: ago(400), last_contact_at: null, ...o,
})
const S = DEFAULT_SETTINGS

describe('telefone', () => {
  it('normaliza como a vitrine (DDD + número ganha 55; zeros à esquerda saem)', () => {
    expect(normalizePhone('(41) 99999-0000')).toBe('5541999990000')
    expect(normalizePhone('041 3333-4444')).toBe('554133334444')
    expect(normalizePhone('+55 41 99999-0000')).toBe('5541999990000')
  })
  it('mesma chave com e sem o 9 extra, com e sem 55', () => {
    expect(phoneKey('5541999990000')).toBe(phoneKey('41 9999-0000'))
    expect(phoneKey('5541999990000')).not.toBe(phoneKey('5511999990000'))
  })
  it('agrupa cadastros duplicados por telefone', () => {
    const g = duplicateGroups([{ id: 'a', phone: '5541999990000' }, { id: 'b', phone: '554199990000' }, { id: 'c', phone: '5541988887777' }])
    expect(g).toHaveLength(1)
    expect(g[0].map((x) => x.id).sort()).toEqual(['a', 'b'])
  })
})

describe('segmentação', () => {
  it('sem pedidos: nenhum segmento, nenhuma categoria', () => {
    const c = classify(row({}), S, NOW, null)
    expect(c.segments).toEqual([])
    expect(c.tier).toBeNull()
    expect(c.avgTicket).toBeNull()
  })
  it('novo: 1 compra dentro do prazo; depois do prazo deixa de ser novo', () => {
    expect(classify(row({ orders_count: 1, total_spent: 30, first_order_at: ago(3), last_order_at: ago(3) }), S, NOW, null).segments).toEqual(['new'])
    expect(classify(row({ orders_count: 1, total_spent: 30, first_order_at: ago(40), last_order_at: ago(40) }), S, NOW, null).segments).toEqual([])
  })
  it('recorrente, frequente e categoria VIP pelos critérios', () => {
    const c = classify(row({ orders_count: 6, total_spent: 450, first_order_at: ago(50), last_order_at: ago(2) }), S, NOW, null)
    expect(c.avgGap).toBe(9.6)
    expect(c.segments).toEqual(expect.arrayContaining(['recurrent', 'frequent', 'vip']))
    expect(c.tier).toBe('Prata')
    expect(c.segments).not.toContain('at_risk')
  })
  it('em risco só com 3+ pedidos e sumiço maior que o costume; inativo depois do limite', () => {
    const risk = classify(row({ orders_count: 4, total_spent: 200, first_order_at: ago(45), last_order_at: ago(30) }), S, NOW, null)
    expect(risk.avgGap).toBe(5)
    expect(risk.segments).toContain('at_risk')
    const twoOrders = classify(row({ orders_count: 2, total_spent: 100, first_order_at: ago(40), last_order_at: ago(35) }), S, NOW, null)
    expect(twoOrders.segments).not.toContain('at_risk')
    const gone = classify(row({ orders_count: 4, total_spent: 200, first_order_at: ago(200), last_order_at: ago(61) }), S, NOW, null)
    expect(gone.segments).toContain('inactive')
    expect(gone.segments).not.toContain('at_risk')
    expect(gone.active).toBe(false)
  })
  it('alto ticket automático só com 10+ clientes recorrentes', () => {
    const few = Array.from({ length: 9 }, (_, i) => row({ orders_count: 2, total_spent: 100 + i * 10, first_order_at: ago(20), last_order_at: ago(1) }))
    expect(highTicketThreshold(few, S)).toBeNull()
    const many = Array.from({ length: 10 }, (_, i) => row({ orders_count: 2, total_spent: 100 + i * 20, first_order_at: ago(20), last_order_at: ago(1) }))
    expect(highTicketThreshold(many, S)).toBe(130) // 20% maiores de 10 tickets (50..140): 130 e 140
    const { customers } = classifyAll(many, S, NOW)
    expect(customers.filter((c) => c.segments.includes('high_ticket'))).toHaveLength(2)
    expect(highTicketThreshold(few, { ...S, high_ticket_min: 60 })).toBe(60)
  })
  it('categoria VIP respeita intervalo médio e tempo de relacionamento quando configurados', () => {
    const s = { ...S, vip_tiers: [{ name: 'Ouro', min_orders: 3, min_spent: 100, max_avg_gap_days: 7, min_days_customer: 30 }] }
    expect(classify(row({ orders_count: 5, total_spent: 300, first_order_at: ago(40), last_order_at: ago(1) }), s, NOW, null).tier).toBeNull()
    expect(classify(row({ orders_count: 8, total_spent: 300, first_order_at: ago(40), last_order_at: ago(1) }), s, NOW, null).tier).toBe('Ouro')
    expect(classify(row({ orders_count: 8, total_spent: 300, first_order_at: ago(20), last_order_at: ago(1) }), s, NOW, null).tier).toBeNull()
  })
})

describe('recuperação e aniversariantes', () => {
  it('período de recuperação alcançado', () => {
    expect(recoveryBucket(14, [15, 30, 45])).toBeNull()
    expect(recoveryBucket(47, [30, 15, 45, 60])).toBe(45)
    expect(recoveryBucket(null, [15])).toBeNull()
  })
  it('dias até o aniversário, inclusive na virada do ano e em 29/02', () => {
    expect(daysUntilBirthday('1990-12-18', '2026-12-18')).toBe(0)
    expect(daysUntilBirthday('1990-12-20', '2026-12-18')).toBe(2)
    expect(daysUntilBirthday('1990-01-02', '2026-12-18')).toBe(15)
    expect(daysUntilBirthday('2000-02-29', '2027-02-27')).toBe(1)
    expect(isBirthdayIn('1990-12-24', '2026-12-18', 'week')).toBe(true)
    expect(isBirthdayIn('1990-12-25', '2026-12-18', 'week')).toBe(false)
    expect(isBirthdayIn('1990-12-31', '2026-12-18', 'month')).toBe(true)
    expect(isBirthdayIn(null, '2026-12-18', 'month')).toBe(false)
  })
})

describe('mensagens e campanhas', () => {
  it('troca as variáveis e mantém as desconhecidas à vista', () => {
    const vars = messageVars({ name: 'Ana Souza', last_order_at: '2026-12-01T15:00:00Z' }, { name: 'Lanches QA', link: 'https://x.test/loja' }, 'VOLTA10')
    expect(renderMessage('Oi {{nome_cliente}}! {{ nome_loja }} · {{cupom}} · {{ultimo_pedido}} {{link_loja}} {{outra}}', vars))
      .toBe('Oi Ana! Lanches QA · VOLTA10 · 01/12/2026 https://x.test/loja {{outra}}')
    expect(unknownVariables('{{nome_cliente}} {{nome}} {{ cupom }}')).toEqual(['nome'])
  })
  it('público por segmento, categoria, produto e dias sem comprar; contato só com consentimento', () => {
    const list = classifyAll([
      row({ id: 'v', orders_count: 6, total_spent: 450, first_order_at: ago(50), last_order_at: ago(2) }),
      row({ id: 'i', orders_count: 2, total_spent: 80, first_order_at: ago(200), last_order_at: ago(90), consent: false }),
      row({ id: 'b', birth_date: '1991-12-20' }),
    ], S, NOW).customers
    const today = '2026-12-18'
    expect(audienceOf('vip', { tier: 'Prata' }, list, { today }).map((c) => c.id)).toEqual(['v'])
    expect(audienceOf('vip', { tier: 'Ouro' }, list, { today })).toEqual([])
    expect(audienceOf('inactive', {}, list, { today }).map((c) => c.id)).toEqual(['i'])
    expect(audienceOf('recovery', { min_days: 30 }, list, { today }).map((c) => c.id)).toEqual(['i'])
    expect(audienceOf('birthday', { range: 'week' }, list, { today }).map((c) => c.id)).toEqual(['b'])
    expect(audienceOf('product', {}, list, { today, productBuyers: new Set(['v']) }).map((c) => c.id)).toEqual(['v'])
    expect(contactable(list[1])).toBe('no_consent')
    expect(contactable({ consent: true, phone: '5541999990000' })).toBe('ok')
    expect(contactable({ consent: true, phone: '55419999' })).toBe('invalid_phone')
  })
})

describe('indicadores, critérios, períodos e CSV', () => {
  it('indicadores da base só com clientes que compraram', () => {
    const { customers } = classifyAll([
      row({ orders_count: 2, total_spent: 100, first_order_at: ago(20), last_order_at: ago(10) }),
      row({ orders_count: 1, total_spent: 50, first_order_at: ago(100), last_order_at: ago(100) }),
      row({}),
    ], S, NOW)
    const s = snapshot(customers)
    expect(s).toMatchObject({ total: 3, withOrders: 2, active: 1, inactive: 1, repurchaseRate: 0.5, avgGap: 10, totalValue: 150, avgPerCustomer: 75, avgTicket: 50 })
    expect(snapshot([]).repurchaseRate).toBeNull()
    expect(revenueBySegment(customers).find((r) => r.segment === 'recurrent')).toEqual({ segment: 'recurrent', customers: 1, total: 100 })
  })
  it('critérios: padrão sem linha no banco e validação das faixas', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings({ inactive_days: 90, recovery_windows: [60, 30], at_risk_factor: '2.50' })).toMatchObject({ inactive_days: 90, recovery_windows: [30, 60], at_risk_factor: 2.5 })
    expect(validateSettings(DEFAULT_SETTINGS)).toBeNull()
    expect(validateSettings({ ...S, inactive_days: 3 })).toMatch(/Inativo/)
    expect(validateSettings({ ...S, vip_tiers: [{ name: ' ', min_orders: 1, min_spent: 0, max_avg_gap_days: null, min_days_customer: null }] })).toMatch(/nome/)
  })
  it('períodos com dias inteiros no fuso da loja', () => {
    const r = periodRange('7d', 'America/Sao_Paulo', NOW)!
    expect(r).toEqual({ from: '2026-12-12T03:00:00.000Z', to: '2026-12-19T03:00:00.000Z' })
    expect(periodRange('today', 'America/Sao_Paulo', NOW)!.from).toBe('2026-12-18T03:00:00.000Z')
    expect(periodRange('custom', 'America/Sao_Paulo', NOW, { from: '2026-12-10', to: '2026-12-01' })).toBeNull()
  })
  it('CSV com ; , BOM e proteção contra fórmulas', () => {
    const csv = toCsv(['Nome', 'Obs'], [['=HYPERLINK("x")', 'a;b'], ['Ana', null]])
    expect(csv.startsWith('\ufeff')).toBe(true)
    expect(csv).toContain(`"'=HYPERLINK(""x"")";"a;b"`)
    expect(csv.endsWith('Ana;')).toBe(true)
  })
})
