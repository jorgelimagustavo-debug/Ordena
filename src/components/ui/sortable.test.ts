import { describe, expect, it } from 'vitest'
import { instructions, reorderById, sortAnnouncements } from '@/components/ui/sortable'
import { DRAG_ROLE, isDragHandleActive } from '@/components/ui/drag-role'

const items = [{ id: 'a', n: 'Calabresa' }, { id: 'b', n: 'Portuguesa' }, { id: 'c', n: 'Margherita' }, { id: 'd', n: 'Quatro queijos' }]
const id = (x: { id: string }) => x.id

describe('reorderById', () => {
  it('leva o item para a posição de quem está embaixo (para baixo e para cima)', () => {
    expect(reorderById(items, id, 'a', 'c')).toEqual({ next: [items[1], items[2], items[0], items[3]], from: 0, to: 2 })
    expect(reorderById(items, id, 'd', 'a')!.next.map(id)).toEqual(['d', 'a', 'b', 'c'])
  })
  it('nada muda ao soltar no mesmo lugar, fora da lista ou com id desconhecido', () => {
    expect(reorderById(items, id, 'b', 'b')).toBeNull()
    expect(reorderById(items, id, 'b', null)).toBeNull()
    expect(reorderById(items, id, 'b', undefined)).toBeNull()
    expect(reorderById(items, id, 'x', 'a')).toBeNull()
  })
  it('não altera a lista original', () => {
    const copy = [...items]
    reorderById(items, id, 'a', 'd')
    expect(items).toEqual(copy)
  })
})

describe('anúncios em português', () => {
  const ids = items.map(id)
  const a = sortAnnouncements((k) => items.find((x) => x.id === k)!.n, (k) => ids.indexOf(String(k)), () => ids.length)
  const active = { id: 'b' } as never
  it('pegar, mover, soltar e cancelar dizem o nome e a posição', () => {
    expect(a.onDragStart({ active })).toBe('Você pegou Portuguesa, na posição 2 de 4.')
    expect(a.onDragOver({ active, over: { id: 'd' } } as never)).toBe('Portuguesa vai para a posição 4 de 4.')
    expect(a.onDragOver({ active, over: null } as never)).toBe('Portuguesa está fora da lista.')
    expect(a.onDragEnd({ active, over: { id: 'a' } } as never)).toBe('Portuguesa ficou na posição 1 de 4.')
    expect(a.onDragEnd({ active, over: null } as never)).toBe('Portuguesa voltou para o lugar.')
    expect(a.onDragCancel({ active, over: null } as never)).toBe('Movimento cancelado. Portuguesa voltou para a posição 2 de 4.')
  })
  it('instruções citam as teclas', () => {
    for (const k of ['Espaço', 'Enter', 'setas', 'Esc']) expect(instructions).toContain(k)
  })
})

describe('isDragHandleActive (Esc no diálogo)', () => {
  const el = (attrs: Record<string, string>) => ({ getAttribute: (k: string) => attrs[k] ?? null }) as unknown as Element
  it('só é verdadeiro na alça de arraste que está pressionada', () => {
    expect(isDragHandleActive(el({ 'aria-roledescription': DRAG_ROLE, 'aria-pressed': 'true' }))).toBe(true)
    expect(isDragHandleActive(el({ 'aria-roledescription': DRAG_ROLE }))).toBe(false)
    expect(isDragHandleActive(el({ 'aria-pressed': 'true' }))).toBe(false)
    expect(isDragHandleActive(null)).toBe(false)
  })
})
