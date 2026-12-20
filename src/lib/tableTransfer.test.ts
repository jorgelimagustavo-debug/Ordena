import { describe, expect, it } from 'vitest'
import { correctableItems, movableItems, moveTargets, optionalReasonIssue, overpaidAfter, parseTabNumber, pickedPayload, pickedSummary,
  tabLabel, targetValue, transferEventText } from './tableTransfer'
import { eventText, type BoardTable } from './tables'
import type { BillItem } from './tableBill'

const fmt = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
const item = (p: Partial<BillItem>): BillItem => ({ id: 'i', round: 1, name: 'Chopp', quantity: 1, total: 10, notes: null, addons: null,
  round_paid: false, paid_quantity: 0, ...p })
const table = (p: Partial<BoardTable>): BoardTable => ({ id: 't', label: 'Mesa 1', sort_order: 1, session: null, kind: 'table', is_active: true, ...p })
const session = { id: 's', opened_at: '2026-12-20T20:00:00Z', guests: null, rounds: 1, total: 10, pending: 0, ready: 0, last_round_at: null }

describe('destinos', () => {
  const tables = [table({ id: 'm1', label: 'Mesa 1', session: { ...session, id: 's1' } }), table({ id: 'm2', label: 'Mesa 2' }),
    table({ id: 'm3', label: 'Mesa 3', session: { ...session, id: 's3' } }), table({ id: 'm4', label: 'Mesa 4', is_active: false }),
    table({ id: 'c5', label: 'Comanda 05', kind: 'tab', tab_number: 5 }), table({ id: 'c6', label: 'Comanda 06', kind: 'tab', tab_number: 6, session: { ...session, id: 's6' } })]
  it('separa comandas abertas (menos a atual) e mesas livres ativas; cartão de comanda livre não aparece como mesa', () => {
    const r = moveTargets(tables, 'm1')
    expect(r.open.map((t) => t.id)).toEqual(['m3', 'c6'])
    expect(r.free.map((t) => t.id)).toEqual(['m2'])
  })
  it('valor do destino', () => {
    expect(targetValue({ kind: 'session', id: 's3', label: 'Mesa 3' })).toBe('session:s3')
    expect(targetValue({ kind: 'tab', number: 4, label: 'Comanda 04' })).toBe('tab')
  })
  it('número de comanda', () => {
    expect(parseTabNumber(' 12 ')).toBe(12)
    expect(parseTabNumber('0')).toBeNull()
    expect(parseTabNumber('10000')).toBeNull()
    expect(parseTabNumber('1a')).toBeNull()
    expect(parseTabNumber('')).toBeNull()
    expect(tabLabel(7)).toBe('Comanda 07')
    expect(tabLabel(123)).toBe('Comanda 123')
  })
  it('motivo opcional: vazio ou de 3 a 200 letras', () => {
    expect(optionalReasonIssue('')).toBeNull()
    expect(optionalReasonIssue('  ')).toBeNull()
    expect(optionalReasonIssue('ab')).toMatch(/3 letras/)
    expect(optionalReasonIssue('Cliente pediu')).toBeNull()
    expect(optionalReasonIssue('x'.repeat(201))).toMatch(/longo/)
  })
})

describe('itens', () => {
  const items = [item({ id: 'a', quantity: 4, total: 40 }), item({ id: 'b', round: 1, name: 'Porção', total: 30, paid_quantity: 1 }),
    item({ id: 'c', round: 2, name: 'Água', quantity: 2, total: 10, paid_quantity: 1 }), item({ id: 'd', round: 3, name: 'Suco', round_paid: true })]
  it('só move o que não está pago (rodada paga e quantidade paga por itens ficam)', () => {
    expect(movableItems({ items }).map((i) => [i.id, i.left])).toEqual([['a', 4], ['c', 1]])
  })
  it('corrige até a quantidade já paga e sabe quando o item é o único da rodada', () => {
    const r = correctableItems({ items })
    expect(r.map((i) => [i.id, i.min, i.alone])).toEqual([['a', 0, false], ['c', 1, true]])
  })
  it('soma e lista dos escolhidos', () => {
    expect(pickedSummary(items, { a: 1, c: 1, b: 0 })).toEqual({ units: 2, value: 15 })
    expect(pickedSummary(items, {})).toEqual({ units: 0, value: 0 })
    expect(pickedPayload({ a: 2, b: 0 })).toEqual([{ id: 'a', quantity: 2 }])
  })
  it('prévia da guarda de saldo: a conta não pode ficar menor que o pago', () => {
    const b = { subtotal: 80, discount: 0, service_pct: 0, paid: 30 }
    expect(overpaidAfter(b, 50)).toBe(false)
    expect(overpaidAfter(b, 50.01)).toBe(true)
    expect(overpaidAfter({ subtotal: 100, discount: 10, service_pct: 10, paid: 66 }, 30)).toBe(false) // 70 − 10 + 6 = 66
    expect(overpaidAfter({ subtotal: 100, discount: 10, service_pct: 10, paid: 66.01 }, 30)).toBe(true)
  })
})

describe('linha do tempo', () => {
  it('itens enviados e recebidos, com motivo', () => {
    expect(transferEventText('items_moved_out', { to: 'Mesa 2', items: [{ name: 'Água', quantity: 2, round: 7 }], reason: 'Mesa errada' }, fmt))
      .toBe('Itens enviados para Mesa 2: 2x Água · Mesa errada')
    expect(transferEventText('items_moved_in', { from: 'Mesa 1', items: [{ name: 'Chopp', quantity: 1 }, { name: 'Porção', quantity: 1 }] }, fmt))
      .toBe('Itens recebidos de Mesa 1: 1x Chopp, 1x Porção')
  })
  it('correção, remoção e rodada cancelada', () => {
    expect(transferEventText('item_corrected', { number: 12, name: 'Chopp', from: 3, to: 2, amount: 10, reason: 'Lançado a mais' }, fmt))
      .toBe('Chopp corrigido de 3 para 2 (rodada #12) · −R$ 10,00 · Lançado a mais')
    expect(transferEventText('item_removed', { number: 12, name: 'Porção', amount: 30, reason: 'Saiu errado' }, fmt))
      .toBe('Porção removido (rodada #12) · −R$ 30,00 · Saiu errado')
    expect(transferEventText('round_cancelled', { number: 9, name: 'Chopp', quantity: 2, amount: 20, reason: 'Desistiu' }, fmt))
      .toBe('Rodada #9 cancelada (2x Chopp) · −R$ 20,00 · Desistiu')
    expect(transferEventText('payment_added', {}, fmt)).toBeNull()
  })
  it('eventText usa os textos novos e mostra o motivo da troca de mesa', () => {
    expect(eventText({ kind: 'transferred', at: '', by: null, data: { from: 'Mesa 1', to: 'Mesa 3', reason: 'Janela' } }, fmt)).toBe('Trocada de Mesa 1 para Mesa 3 · Janela')
    expect(eventText({ kind: 'transferred', at: '', by: null, data: { from: 'Mesa 1', to: 'Comanda 21' } }, fmt)).toBe('Trocada de Mesa 1 para Comanda 21')
    expect(eventText({ kind: 'item_removed', at: '', by: null, data: { number: 1, name: 'Suco', amount: 5, reason: 'erro' } }, fmt)).toBe('Suco removido (rodada #1) · −R$ 5,00 · erro')
    expect(eventText({ kind: 'desconhecido', at: '', by: null, data: null }, fmt)).toBe('desconhecido')
  })
})
