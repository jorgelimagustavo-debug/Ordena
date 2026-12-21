import { describe, expect, it } from 'vitest'
import { boardStats, eventText, historyRange, historyTotals, matchBoard, phoneIssue, sessionStatus, splitBoard, tabLabel, tabNumberIssue,
  tableStatus, tableSummary, SESSION_STATUS, TABLE_STATUS, type BoardTable, type HistoryRow } from './tables'

const fmt = (v: number) => `R$ ${v.toFixed(2)}`
const NOW = new Date('2026-12-19T20:00:00Z').getTime()
const ago = (m: number) => new Date(NOW - m * 60000).toISOString()
const session = (o: Partial<NonNullable<BoardTable['session']>> = {}) =>
  ({ id: 's', opened_at: ago(20), guests: 2, rounds: 1, total: 50, pending: 0, ready: 0, last_round_at: ago(5), ...o })
const table = (label: string, o: Partial<BoardTable> = {}): BoardTable => ({ id: label, label, sort_order: 0, session: null, kind: 'table', manual_status: 'available', ...o })
const tab = (n: number, o: Partial<BoardTable> = {}): BoardTable => table(tabLabel(n), { kind: 'tab', tab_number: n, session: session(), ...o })

describe('ORDENA Comandas: situação', () => {
  it('comanda: aberta sem pedidos, em atendimento, aguardando pagamento, encerrada e cancelada', () => {
    expect(sessionStatus({ rounds: 0 })).toBe('open')
    expect(sessionStatus({ rounds: 2 })).toBe('serving')
    expect(sessionStatus({ rounds: 2, payment_requested_at: ago(1) })).toBe('awaiting_payment')
    expect(sessionStatus({ status: 'closed', rounds: 2, payment_requested_at: ago(1) })).toBe('closed')
    expect(sessionStatus({ status: 'cancelled', rounds: 0 })).toBe('cancelled')
    expect(SESSION_STATUS.awaiting_payment.label).toBe('Aguardando pagamento')
  })
  it('comanda detalhada: rodada cancelada não conta como atendimento', () => {
    expect(sessionStatus({ status: 'open', rounds: [{ status: 'cancelled' }, { status: 'cancelled' }] })).toBe('open')
    expect(sessionStatus({ status: 'open', rounds: [{ status: 'cancelled' }, { status: 'ready' }] })).toBe('serving')
  })
  it('mesa: livre, reservada, aguardando limpeza, ocupada e aguardando pagamento', () => {
    expect(tableStatus(table('Mesa 1'))).toBe('free')
    expect(tableStatus(table('Mesa 1', { manual_status: 'reserved' }))).toBe('reserved')
    expect(tableStatus(table('Mesa 1', { manual_status: 'cleaning' }))).toBe('cleaning')
    expect(tableStatus(table('Mesa 1', { session: session() }))).toBe('occupied')
    expect(tableStatus(table('Mesa 1', { session: session({ payment_requested_at: ago(1) }) }))).toBe('awaiting_payment')
    expect(tableStatus({ session: null })).toBe('free') // formato antigo, sem status manual
    expect(TABLE_STATUS.cleaning).toBe('Aguardando limpeza')
  })
  it('texto acessível: mesa reservada, comanda aberta com cliente e conta pedida', () => {
    expect(tableSummary(table('Mesa 4', { manual_status: 'reserved' }), fmt, NOW)).toBe('Mesa 4, reservada')
    expect(tableSummary(table('Mesa 4', { manual_status: 'cleaning' }), fmt, NOW)).toBe('Mesa 4, aguardando limpeza')
    expect(tableSummary(tab(7, { session: session({ customer_name: 'Ana', payment_requested_at: ago(1) }) }), fmt, NOW))
      .toBe('Comanda 07, aberta há 20 min, 1 rodada, R$ 50.00, Ana, aguardando pagamento')
    expect(tableSummary(table('Mesa 1'), fmt, NOW)).toBe('Mesa 1, livre')
  })
})

describe('ORDENA Comandas: quadro', () => {
  const board = [table('Mesa 1', { session: session({ total: 30, ready: 1 }) }), table('Mesa 2', { name: 'Janela' }),
    tab(1, { session: session({ customer_name: 'João Ávila', total: 20.1, payment_requested_at: ago(2) }) }), tab(12, { session: session({ responsible_name: 'Bia' }) }),
    tab(3, { session: null })]
  it('separa mesas e comandas abertas (cartão sem comanda aberta não aparece)', () => {
    const { tables, tabs } = splitBoard(board)
    expect(tables.map((t) => t.label)).toEqual(['Mesa 1', 'Mesa 2'])
    expect(tabs.map((t) => t.label)).toEqual(['Comanda 01', 'Comanda 12'])
  })
  it('números do topo', () => {
    expect(boardStats(board)).toEqual({ tabs: 2, tables: 2, occupied: 1, awaiting: 1, ready: 1, open_total: 100.1 })
    expect(boardStats([])).toEqual({ tabs: 0, tables: 0, occupied: 0, awaiting: 0, ready: 0, open_total: 0 })
  })
  it('busca por número, cliente (sem acento), nome da mesa e responsável', () => {
    expect(board.filter((t) => matchBoard(t, '12')).map((t) => t.label)).toEqual(['Comanda 12'])
    expect(board.filter((t) => matchBoard(t, 'avila')).map((t) => t.label)).toEqual(['Comanda 01'])
    expect(board.filter((t) => matchBoard(t, 'janela')).map((t) => t.label)).toEqual(['Mesa 2'])
    expect(board.filter((t) => matchBoard(t, 'bia')).map((t) => t.label)).toEqual(['Comanda 12'])
    expect(board.filter((t) => matchBoard(t, '  ')).length).toBe(5)
  })
  it('rótulo da comanda com 2 dígitos', () => {
    expect(tabLabel(1)).toBe('Comanda 01')
    expect(tabLabel(15)).toBe('Comanda 15')
    expect(tabLabel(120)).toBe('Comanda 120')
  })
})

describe('ORDENA Comandas: formulário', () => {
  it('telefone opcional com DDD', () => {
    expect(phoneIssue('')).toBeNull()
    expect(phoneIssue('(41) 98888-7777')).toBeNull()
    expect(phoneIssue('+55 41 98888-7777')).toBeNull()
    expect(phoneIssue('9888-7777')).toBe('Informe DDD e número')
  })
  it('número da comanda: vazio = automático', () => {
    expect(tabNumberIssue('')).toBeNull()
    expect(tabNumberIssue('15')).toBeNull()
    expect(tabNumberIssue('0')).toBe('De 1 a 9999')
    expect(tabNumberIssue('10000')).toBe('De 1 a 9999')
    expect(tabNumberIssue('1a')).toBe('Use só números')
  })
})

describe('ORDENA Comandas: linha do tempo e histórico', () => {
  it('textos dos eventos', () => {
    const e = (kind: string, data: Record<string, unknown> = {}) => eventText({ kind, at: ago(1), by: null, data }, fmt)
    expect(e('opened', { guests: 3 })).toBe('Aberta para 3 pessoas')
    expect(e('opened')).toBe('Aberta')
    expect(e('round_added', { number: 42, total: 36 })).toBe('Rodada #42 lançada · R$ 36.00')
    expect(e('transferred', { from: 'Comanda 15', to: 'Mesa 1' })).toBe('Trocada de Comanda 15 para Mesa 1')
    expect(e('bill_requested')).toBe('Conta pedida')
    expect(e('bill_request_cancelled')).toBe('Pedido de conta desfeito')
    expect(e('responsible_changed', { to: 'Bia' })).toBe('Responsável: Bia')
    expect(e('closed', { total: 36, payment_method: 'card' })).toBe('Conta fechada · R$ 36.00')
    expect(e('cancelled')).toBe('Comanda cancelada (sem pedidos)')
  })
  it('período em datas no fuso da loja', () => {
    const sp = 'America/Sao_Paulo'
    const d = Date.UTC(2026, 11, 19, 15, 0) // 12h em Brasília
    expect(historyRange('today', sp, d)).toEqual({ from: '2026-12-19', to: '2026-12-19' })
    expect(historyRange('7d', sp, d)).toEqual({ from: '2026-12-13', to: '2026-12-19' })
    expect(historyRange('30d', sp, Date.UTC(2027, 0, 5, 15))).toEqual({ from: '2026-12-07', to: '2027-01-05' })
  })
  it('virada do dia: 22h em Brasília (01h UTC do dia seguinte) continua sendo "hoje" da loja', () => {
    const sp = 'America/Sao_Paulo'
    const late = Date.UTC(2026, 11, 22, 1, 0) // 21/12 22:00 em Brasília
    expect(historyRange('today', sp, late)).toEqual({ from: '2026-12-21', to: '2026-12-21' })
    expect(historyRange('7d', sp, late)).toEqual({ from: '2026-12-15', to: '2026-12-21' })
    expect(historyRange('today', sp, Date.UTC(2026, 11, 22, 2, 59))).toEqual({ from: '2026-12-21', to: '2026-12-21' }) // 23:59
    expect(historyRange('today', sp, Date.UTC(2026, 11, 22, 3, 0))).toEqual({ from: '2026-12-22', to: '2026-12-22' }) // 00:00
    expect(historyRange('today', 'UTC', late)).toEqual({ from: '2026-12-22', to: '2026-12-22' })
    // virada de mês e de ano no fuso da loja
    expect(historyRange('30d', sp, Date.UTC(2027, 0, 1, 2, 0))).toEqual({ from: '2026-12-02', to: '2026-12-31' })
  })
  it('totais: só as encerradas somam', () => {
    const r = (status: HistoryRow['status'], total: number) => ({ status, total } as HistoryRow)
    expect(historyTotals([r('closed', 36), r('closed', 10.5), r('cancelled', 0), r('open', 99)])).toEqual({ closed: 2, cancelled: 1, open: 1, total: 46.5 })
  })
})
