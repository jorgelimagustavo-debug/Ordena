import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBusyGate, LOAD_TIMEOUT_MESSAGE, loadErrorText, settleQuery } from './busy'

const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const p = new Promise<T>((a, b) => { resolve = a; reject = b }); return { p, resolve, reject } }

describe('createBusyGate', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('executa uma ação e libera ao terminar', async () => {
    const changes: (string | null)[] = []
    const g = createBusyGate({ onChange: (k) => changes.push(k) })
    await expect(g.run('a', () => 1)).resolves.toBe(1)
    expect(changes).toEqual(['a', null])
    expect(g.current()).toBeNull()
  })

  it('não executa uma segunda ação enquanto a primeira está em andamento (nem a mesma, nem outra)', async () => {
    const g = createBusyGate({ onChange: () => {} })
    const d = deferred<string>()
    const first = g.run('salvar', () => d.p)
    const second = vi.fn(() => 'x')
    await expect(g.run('despachar', second)).resolves.toBeUndefined()
    await expect(g.run('salvar', second)).resolves.toBeUndefined()
    expect(second).not.toHaveBeenCalled()
    d.resolve('ok')
    await expect(first).resolves.toBe('ok')
    await expect(g.run('despachar', second)).resolves.toBe('x')
  })

  it('libera a trava também quando a ação falha', async () => {
    const g = createBusyGate({ onChange: () => {} })
    await expect(g.run('a', () => Promise.reject(new Error('rede')))).rejects.toThrow('rede')
    expect(g.current()).toBeNull()
  })

  it('tempo limite: libera os botões, avisa e não deixa o fim tardio soltar outra ação', async () => {
    const onTimeout = vi.fn()
    const g = createBusyGate({ onChange: () => {}, onTimeout, timeoutMs: 1000 })
    const slow = deferred<void>()
    const first = g.run('lenta', () => slow.p)
    await vi.advanceTimersByTimeAsync(1000)
    expect(onTimeout).toHaveBeenCalledWith('lenta')
    expect(g.current()).toBeNull()
    const next = deferred<void>()
    const second = g.run('nova', () => next.p)
    slow.resolve()
    await first
    expect(g.current()).toBe('nova') // o fim da ação antiga não libera a nova
    next.resolve(); await second
    expect(g.current()).toBeNull()
  })
})

describe('settleQuery', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('devolve a resposta normal', async () => {
    await expect(settleQuery(() => Promise.resolve({ data: [1], error: null }))).resolves.toEqual({ data: [1], error: null })
  })
  it('exceção vira erro (não lista vazia)', async () => {
    const r = await settleQuery(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(r.data).toBeNull()
    expect(r.error).toMatchObject({ code: 'network', message: 'Failed to fetch' })
  })
  it('consulta presa vira erro de tempo limite', async () => {
    const r = settleQuery(() => new Promise<{ data: unknown; error: unknown }>(() => {}), { timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(500)
    await expect(r).resolves.toMatchObject({ data: null, error: { code: 'timeout', message: LOAD_TIMEOUT_MESSAGE } })
  })
})

describe('loadErrorText', () => {
  it('traduz falha de rede do navegador', () => {
    expect(loadErrorText('TypeError: Failed to fetch')).toBe('Sem conexão com o servidor.')
    expect(loadErrorText('NetworkError when attempting to fetch resource.')).toBe('Sem conexão com o servidor.')
    expect(loadErrorText('Load failed')).toBe('Sem conexão com o servidor.')
  })
  it('mantém mensagens do banco', () => { expect(loadErrorText('Ação não permitida para o seu perfil ou plano.')).toBe('Ação não permitida para o seu perfil ou plano.') })
})
