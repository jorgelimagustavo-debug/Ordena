import { describe, expect, it } from 'vitest'
import { addDays, dayCounts, dayLabel, emailIssue, guestsIssue, keepChoice, NO_SLOTS_MESSAGE, reservationIssues, reservationMessage,
  reservationWhatsappUrl, shortDate, slotsMessage, tableOptionLabel, tablesAt, upcomingByTable, type Reservation, type ReservationForm,
  type ReservationSlot } from './reservations'
import { phoneIssue } from './tables'

const slot = (time: string, labels: string[]): ReservationSlot => ({ time, starts_at: `2026-12-21T${time}:00-03:00`, ends_at: '',
  tables: labels.map((l, i) => ({ id: `t${l}`, label: l, capacity: i + 2, sector_name: null })) })
const res = (p: Partial<Reservation>): Reservation => ({ id: 'r', status: 'booked', time: '19:00', end_time: '21:00', date: '2026-12-21',
  starts_at: '2026-12-21T22:00:00Z', ends_at: '2026-12-22T00:00:00Z', table_id: 't1', table_label: 'Mesa 1', table_capacity: 2, guests: 2,
  customer_name: 'Ana Souza', customer_phone: null, customer_email: null, customer_linked: false, notes: null, session_id: null,
  table_busy: false, late: false, can_seat: false, ...p })
const form = (p: Partial<ReservationForm> = {}): ReservationForm => ({ name: 'Ana', email: '', phone: '', guests: '2', date: '2026-12-21', time: '19:00', table: '', notes: '', ...p })

describe('Reservas: datas na data da loja (sem converter fuso)', () => {
  it('soma dias atravessando mês e ano', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('rótulos Hoje, Amanhã e dia da semana', () => {
    expect(dayLabel('2026-12-19', '2026-12-19')).toBe('Hoje')
    expect(dayLabel('2026-12-20', '2026-12-19')).toBe('Amanhã')
    expect(dayLabel('2026-12-25', '2026-12-19')).toBe('sexta, 25/12')
    expect(shortDate('2027-01-05')).toBe('05/01')
  })
})

describe('Reservas: formulário', () => {
  it('nome, pessoas, dia e horário são obrigatórios; e-mail e telefone opcionais', () => {
    expect(reservationIssues(form(), phoneIssue)).toEqual({})
    expect(reservationIssues(form({ name: ' ', guests: '0', time: '', date: '' }), phoneIssue)).toEqual({
      name: 'Informe o nome do cliente', guests: 'De 1 a 99 pessoas', time: 'Escolha um horário livre', date: 'Escolha o dia' })
  })
  it('e-mail e telefone, se informados, precisam ser válidos', () => {
    expect(emailIssue('')).toBeNull()
    expect(emailIssue(' ana@exemplo.com ')).toBeNull()
    expect(emailIssue('ana@')).toBe('Confira o e-mail')
    expect(reservationIssues(form({ email: 'x', phone: '9999' }), phoneIssue)).toEqual({ email: 'Confira o e-mail', phone: 'Informe DDD e número' })
  })
  it('pessoas de 1 a 99, só números', () => {
    expect(guestsIssue('2')).toBeNull()
    expect(guestsIssue('100')).toBe('De 1 a 99 pessoas')
    expect(guestsIssue('2,5')).toBe('Informe quantas pessoas')
  })
})

describe('Reservas: horários e mesas livres', () => {
  const slots = [slot('19:00', ['Mesa 1', 'Mesa 2']), slot('19:30', ['Mesa 2'])]
  it('mesas do horário escolhido, na ordem da escolha automática', () => {
    expect(tablesAt(slots, '19:00').map((t) => t.label)).toEqual(['Mesa 1', 'Mesa 2'])
    expect(tablesAt(slots, '20:00')).toEqual([])
  })
  it('ao recarregar, mantém horário e mesa só se continuarem livres', () => {
    expect(keepChoice(slots, '19:00', 'tMesa 2')).toEqual({ time: '19:00', table: 'tMesa 2' })
    expect(keepChoice(slots, '19:30', 'tMesa 1')).toEqual({ time: '19:30', table: '' })
    expect(keepChoice(slots, '20:00', 'tMesa 1')).toEqual({ time: '', table: '' })
  })
  it('mensagem clara quando não há horário livre', () => {
    expect(slotsMessage('full')).toBe('Nenhum horário livre neste dia. Tente outro dia ou menos pessoas.')
    expect(slotsMessage(null)).toBe(NO_SLOTS_MESSAGE)
    expect(slotsMessage('closed')).toBe('A loja não abre neste dia. Escolha outro dia.')
    expect(slotsMessage('out_of_range', '2027-02-17')).toBe('Escolha um dia entre hoje e 17/02.')
  })
  it('rótulo da mesa com lugares e setor', () => {
    expect(tableOptionLabel({ id: 'a', label: 'Mesa 2', capacity: 4, sector_name: 'Varanda' })).toBe('Mesa 2 · 4 lugares · Varanda')
    expect(tableOptionLabel({ id: 'a', label: 'Mesa 9', capacity: null, sector_name: null })).toBe('Mesa 9')
  })
})

describe('Reservas: agenda e quadro', () => {
  it('resumo do dia conta pessoas só das confirmadas', () => {
    expect(dayCounts([res({ guests: 4 }), res({ guests: 2, status: 'seated' }), res({ status: 'no_show' }), res({ status: 'cancelled' })]))
      .toEqual({ booked: 1, seated: 1, no_show: 1, cancelled: 1, guests: 4 })
  })
  it('aviso no quadro: próxima reserva confirmada de cada mesa nas próximas 2 horas', () => {
    const now = Date.parse('2026-12-21T21:00:00Z')
    const list = [
      res({ id: 'b', table_id: 't1', starts_at: '2026-12-21T22:30:00Z', ends_at: '2026-12-22T00:30:00Z', time: '19:30' }),
      res({ id: 'a', table_id: 't1', starts_at: '2026-12-21T22:00:00Z', ends_at: '2026-12-22T00:00:00Z' }),
      res({ id: 'c', table_id: 't2', starts_at: '2026-12-21T23:30:00Z', ends_at: '2026-12-22T01:30:00Z' }),
      res({ id: 'd', table_id: 't3', status: 'cancelled' }),
      res({ id: 'e', table_id: 't4', starts_at: '2026-12-21T19:00:00Z', ends_at: '2026-12-21T20:59:00Z' }),
    ]
    const m = upcomingByTable(list, now)
    expect([...m.keys()]).toEqual(['t1'])
    expect(m.get('t1')!.id).toBe('a')
  })
  it('mensagem do WhatsApp sem promessa automática e sem formatação injetada', () => {
    expect(reservationMessage(res({ customer_name: '*Ana* Souza' }), 'Bistrô _X_', '2026-12-21'))
      .toBe('Olá, Ana! Sua reserva no Bistrô X está confirmada para hoje, às 19:00, para 2 pessoas (Mesa 1). Até lá!')
    expect(reservationMessage(res({ guests: 1, date: '2026-12-25' }), 'Bistrô', '2026-12-21')).toContain('para sexta, 25/12, às 19:00, para 1 pessoa')
  })
  it('link wa.me só com telefone', () => {
    expect(reservationWhatsappUrl(res({}), 'Bistrô', '2026-12-21')).toBeNull()
    expect(reservationWhatsappUrl(res({ customer_phone: '5541988887777' }), 'Bistrô', '2026-12-21')).toMatch(/^https:\/\/wa\.me\/5541988887777\?text=/)
  })
})
