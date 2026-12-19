import { describe, expect, it } from 'vitest'
import { addDays, brDate, bucketOf, diffDays, dueLabel, isSoon, JOB_TITLES, occurrences, pendingTotal, previewDates, reminderKey, reminderText, reminderTone,
  remindLabel, REMIND_DAY_OPTIONS, suggestJobTitle } from './payables'

describe('contas a pagar: datas (espelho de private.payables_dates)', () => {
  it('mensal dia 31 vira o último dia do mês', () => {
    expect(occurrences('monthly', '2027-01-31', 31, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })
  it('mensal dia 30 em ano bissexto cai em 29/02', () => {
    expect(occurrences('monthly', '2028-01-30', 30, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29'])
  })
  it('mensal respeita o "desde" e o dia do início quando não há dia escolhido', () => {
    expect(occurrences('monthly', '2027-01-10', null, '2027-02-11', '2027-04-30')).toEqual(['2027-03-10', '2027-04-10'])
  })
  it('semanal e quinzenal contam a partir do início', () => {
    expect(occurrences('weekly', '2027-01-01', null, '2027-01-10', '2027-01-31')).toEqual(['2027-01-15', '2027-01-22', '2027-01-29'])
    expect(occurrences('biweekly', '2027-01-01', null, '2027-01-01', '2027-02-01')).toEqual(['2027-01-01', '2027-01-15', '2027-01-29'])
  })
  it('anual 29/02 vira 28/02 nos anos comuns', () => {
    expect(occurrences('yearly', '2028-02-29', null, '2028-01-01', '2030-12-31')).toEqual(['2028-02-29', '2029-02-28', '2030-02-28'])
  })
  it('única só gera a própria data dentro do intervalo', () => {
    expect(occurrences('once', '2027-05-05', null, '2027-05-01', '2027-05-31')).toEqual(['2027-05-05'])
    expect(occurrences('once', '2027-05-05', null, '2027-06-01', '2027-06-30')).toEqual([])
  })
  it('virada de ano e intervalo vazio', () => {
    expect(occurrences('monthly', '2026-11-15', 15, '2026-12-01', '2027-01-31')).toEqual(['2026-12-15', '2027-01-15'])
    expect(occurrences('weekly', '2027-01-01', null, '2027-02-01', '2027-01-01')).toEqual([])
  })
  it('prévia: recorrência não volta antes de hoje; única pode estar no passado; respeita o fim', () => {
    expect(previewDates('monthly', '2026-09-05', 5, null, '2026-12-18')).toEqual(['2027-01-05', '2027-02-05', '2027-03-05'])
    expect(previewDates('once', '2026-12-10', null, null, '2026-12-18')).toEqual(['2026-12-10'])
    expect(previewDates('weekly', '2026-12-18', null, '2026-12-26', '2026-12-18')).toEqual(['2026-12-18', '2026-12-25'])
    expect(previewDates('monthly', '', 5, null, '2026-12-18')).toEqual([])
  })
  it('somar e diferença de dias sem depender do fuso do navegador', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(diffDays('2027-03-01', '2027-02-27')).toBe(2)
    expect(brDate('2027-03-01')).toBe('01/03/2027')
    expect(brDate(null)).toBe('—')
  })
})

describe('contas a pagar: lembretes e situação', () => {
  const today = '2026-12-18'
  it('classifica atrasada, hoje, próxima, paga e cancelada', () => {
    expect(bucketOf({ status: 'pending', due_date: '2026-12-17' }, today)).toBe('overdue')
    expect(bucketOf({ status: 'pending', due_date: today }, today)).toBe('today')
    expect(bucketOf({ status: 'pending', due_date: '2026-12-19' }, today)).toBe('upcoming')
    expect(bucketOf({ status: 'paid', due_date: '2026-12-01' }, today)).toBe('paid')
    expect(bucketOf({ status: 'cancelled', due_date: '2026-12-01' }, today)).toBe('cancelled')
  })
  it('descreve o vencimento em português', () => {
    expect(dueLabel(today, today)).toBe('vence hoje')
    expect(dueLabel('2026-12-19', today)).toBe('vence amanhã')
    expect(dueLabel('2026-12-17', today)).toBe('venceu ontem')
    expect(dueLabel('2026-12-15', today)).toBe('venceu há 3 dias')
    expect(dueLabel('2026-12-23', today)).toBe('vence em 5 dias')
  })
  it('texto do lembrete e total pendente', () => {
    expect(reminderText({ today_count: 0, overdue_count: 0 })).toBe('')
    expect(reminderText(null)).toBe('')
    expect(reminderText({ today_count: 1, overdue_count: 0 })).toBe('1 conta vence hoje')
    expect(reminderText({ today_count: 2, overdue_count: 1 })).toBe('1 conta atrasada e 2 contas vencem hoje')
    expect(pendingTotal({ today_count: 2, overdue_count: 3 })).toBe(5)
  })
  it('aviso antecipado: texto, total, cor e opções', () => {
    expect(reminderText({ today_count: 0, overdue_count: 0, soon_count: 2, remind_days: 3 })).toBe('2 contas vencem nos próximos 3 dias')
    expect(reminderText({ today_count: 0, overdue_count: 0, soon_count: 1, remind_days: 1 })).toBe('1 conta vence amanhã')
    expect(reminderText({ today_count: 0, overdue_count: 0, soon_count: 1 })).toBe('1 conta vence nos próximos 3 dias')
    expect(reminderText({ today_count: 1, overdue_count: 2, soon_count: 3, remind_days: 7 }))
      .toBe('2 contas atrasadas, 1 conta vence hoje e 3 contas vencem nos próximos 7 dias')
    expect(reminderText({ today_count: 1, overdue_count: 0, soon_count: 0, remind_days: 5 })).toBe('1 conta vence hoje')
    expect(pendingTotal({ today_count: 1, overdue_count: 2, soon_count: 4 })).toBe(7)
    expect(reminderTone({ today_count: 1, overdue_count: 1 })).toBe('danger')
    expect(reminderTone({ today_count: 1, overdue_count: 0, soon_count: 2 })).toBe('warning')
    expect(reminderTone({ today_count: 0, overdue_count: 0, soon_count: 2 })).toBe('info')
    expect(REMIND_DAY_OPTIONS[0]).toBe(0)
    expect(Math.max(...REMIND_DAY_OPTIONS)).toBe(15)
    expect([remindLabel(0), remindLabel(1), remindLabel(3)]).toEqual(['Só no dia do vencimento', '1 dia antes', '3 dias antes'])
  })
  it('conta dentro da antecedência', () => {
    const today = '2026-12-18'
    expect(isSoon({ status: 'pending', due_date: '2026-12-21' }, today, 3)).toBe(true)
    expect(isSoon({ status: 'pending', due_date: '2026-12-22' }, today, 3)).toBe(false)
    expect(isSoon({ status: 'pending', due_date: today }, today, 3)).toBe(false)
    expect(isSoon({ status: 'paid', due_date: '2026-12-19' }, today, 3)).toBe(false)
    expect(isSoon({ status: 'pending', due_date: '2026-12-19' }, today, 0)).toBe(false)
  })
  it('assinatura dos lembretes muda só com mudança relevante', () => {
    const base = { today: '2026-12-18', today_count: 1, today_amount: 10, overdue_count: 0, overdue_amount: 0, payroll_today: 0, payroll_overdue: 0, remind_days: 3, soon_count: 0, soon_amount: 0 }
    expect(reminderKey(base)).toBe(reminderKey({ ...base }))
    expect(reminderKey(base)).not.toBe(reminderKey({ ...base, soon_count: 1, soon_amount: 5 }))
    expect(reminderKey(base)).not.toBe(reminderKey({ ...base, today: '2026-12-19' }))
    expect(reminderKey(null)).toBe('')
  })
  it('cinco cargos de pagamento, com sugestão a partir do papel de acesso', () => {
    expect(Object.values(JOB_TITLES)).toEqual(['Entregador', 'Cozinheiro(a)', 'Atendente', 'Gerente', 'Garçom'])
    expect(suggestJobTitle('kitchen')).toBe('cook')
    expect(suggestJobTitle('courier')).toBe('courier')
    expect(suggestJobTitle('manager')).toBe('manager')
    expect(suggestJobTitle('attendant')).toBe('attendant')
    expect(suggestJobTitle('waiter')).toBe('waiter') // papel de acesso Garçom → cargo Garçom (só sugestão)
  })
})
