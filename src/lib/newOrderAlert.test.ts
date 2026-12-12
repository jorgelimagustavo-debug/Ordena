import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanSeen, loadSeen, markSeen, setSoundEnabled, soundEnabled } from './newOrderAlert'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  }
})
afterEach(() => { delete (globalThis as { localStorage?: Storage }).localStorage })

describe('pedidos vistos neste aparelho', () => {
  it('saneia: só ids válidos, sem repetição, até 300', () => {
    expect(cleanSeen('x')).toEqual([])
    expect(cleanSeen([id(1), 'lixo', 3, id(1), id(2)])).toEqual([id(1), id(2)])
    expect(cleanSeen(Array.from({ length: 350 }, (_, i) => id(i))).length).toBe(300)
  })
  it('marca por loja, sem misturar lojas', () => {
    markSeen('t1', [id(1)])
    markSeen('t1', [id(2), id(1)])
    expect(loadSeen('t1')).toEqual([id(2), id(1)])
    expect(loadSeen('t2')).toEqual([])
  })
  it('dado corrompido não quebra o painel', () => {
    store.set('ordena:pedidos-vistos:t1', '{quebrado')
    expect(loadSeen('t1')).toEqual([])
  })
  it('som ligado por padrão; preferência por aparelho', () => {
    expect(soundEnabled()).toBe(true)
    setSoundEnabled(false); expect(soundEnabled()).toBe(false)
    setSoundEnabled(true); expect(soundEnabled()).toBe(true)
  })
})
