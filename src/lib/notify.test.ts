import { beforeEach, describe, expect, it, vi } from 'vitest'

const custom = vi.fn((_render: unknown, _opts?: { id?: string | number; duration?: number }) => 'id-1')
const dismiss = vi.fn()
vi.mock('sonner', () => ({ toast: { custom: (...a: [unknown, { id?: string | number; duration?: number }?]) => custom(...a), dismiss: (id?: unknown) => dismiss(id) }, Toaster: () => null }))
const copyText = vi.fn<(t: string) => Promise<boolean>>()
vi.mock('@/lib/clipboard', () => ({ copyText: (t: string) => copyText(t) }))

const { notify, notifyDuration } = await import('./notify')

type Card = { props: { tone: string; message: unknown; action?: unknown; onClose: () => void } }
const lastCard = () => (custom.mock.calls.at(-1)![0] as (id: string) => Card)('id-1')
const lastOpts = () => custom.mock.calls.at(-1)![1]

beforeEach(() => { custom.mockClear(); dismiss.mockClear(); copyText.mockReset() })

describe('notifyDuration', () => {
  it('mantém os tempos do aviso anterior', () => {
    expect(notifyDuration('ok')).toBe(3500)
    expect(notifyDuration('info')).toBe(3500)
    expect(notifyDuration('error')).toBe(7000)
    expect(notifyDuration('warning')).toBe(7000)
  })
  it('aviso com ação fica mais tempo; duração explícita vence', () => {
    expect(notifyDuration('ok', { action: { label: 'Desfazer', onClick: () => {} } })).toBe(7000)
    expect(notifyDuration('error', { duration: 1000 })).toBe(1000)
  })
})

describe('notify', () => {
  it('a forma antiga toast(texto, tom) usa o mesmo cartão', () => {
    notify('Pedido aceito')
    expect(lastCard().props.tone).toBe('ok')
    expect(lastCard().props.message).toBe('Pedido aceito')
    notify('Falhou', 'error')
    expect(lastCard().props.tone).toBe('error')
    expect(lastOpts()?.duration).toBe(7000)
  })
  it('atalhos com tom certo e id repassado (substitui em vez de empilhar)', () => {
    notify.success('a'); expect(lastCard().props.tone).toBe('ok')
    notify.warning('b'); expect(lastCard().props.tone).toBe('warning')
    notify.info('c', { id: 'x' }); expect(lastCard().props.tone).toBe('info'); expect(lastOpts()?.id).toBe('x')
    notify.error('d'); expect(lastCard().props.tone).toBe('error')
  })
  it('fechar o cartão dispensa o aviso certo', () => {
    notify.success('a')
    lastCard().props.onClose()
    expect(dismiss).toHaveBeenCalledWith('id-1')
  })
  it('copy avisa sucesso e devolve true', async () => {
    copyText.mockResolvedValue(true)
    expect(await notify.copy('https://x', { success: 'Link copiado' })).toBe(true)
    expect(copyText).toHaveBeenCalledWith('https://x')
    expect(lastCard().props).toMatchObject({ tone: 'ok', message: 'Link copiado' })
  })
  it('copy avisa erro com orientação e devolve false', async () => {
    copyText.mockResolvedValue(false)
    expect(await notify.copy('x')).toBe(false)
    expect(lastCard().props.tone).toBe('error')
    expect(String(lastCard().props.message)).toMatch(/copie manualmente/)
  })
})

describe('tempo máximo do aviso (pausa por hover não prende a tela)', () => {
  it('dispensa sozinho em duração + HOVER_GRACE_MS, mesmo pausado', async () => {
    vi.useFakeTimers()
    const { HOVER_GRACE_MS } = await import('./notify')
    notify.success('a')
    vi.advanceTimersByTime(3500 + HOVER_GRACE_MS - 1)
    expect(dismiss).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(dismiss).toHaveBeenCalledWith('id-1')
    vi.useRealTimers()
  })
  it('aviso atualizado pelo mesmo id ganha prazo novo', async () => {
    vi.useFakeTimers()
    const { HOVER_GRACE_MS } = await import('./notify')
    notify.info('Salvando…', { id: 'id-1', duration: 1000 })
    vi.advanceTimersByTime(900)
    notify.success('Salvo', { id: 'id-1' })
    vi.advanceTimersByTime(1000 + HOVER_GRACE_MS)
    expect(dismiss).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3500 - 1000)
    expect(dismiss).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
