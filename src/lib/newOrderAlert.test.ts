import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { alertTick, ANNOUNCED_TTL_MS, cleanLog, cleanSeen, decideAlert, loadAnnounced, loadSeen, loadSoundPrefs, markSeen, REPEAT_MS, REPEATS, saveSoundPrefs,
  setSoundEnabled, soundEnabled, TONE_NOTES, TONES, tryLock, type AnnounceLog } from './newOrderAlert'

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


describe('preferências de toque e repetição', () => {
  it('padrão = comportamento anterior (duplo, até aceitar)', () => {
    expect(loadSoundPrefs()).toEqual({ tone: 'duplo', repeat: 'until' })
  })
  it('migra "ordena:alerta-som = off" para desligado e remove a chave antiga', () => {
    store.set('ordena:alerta-som', 'off')
    expect(loadSoundPrefs().repeat).toBe('off')
    expect(store.has('ordena:alerta-som')).toBe(false)
    expect(store.get('ordena:alerta-repeticao')).toBe('off')
    expect(loadSoundPrefs().repeat).toBe('off')
  })
  it('chave antiga com outro valor vira o padrão; a escolha nova prevalece sobre a antiga', () => {
    store.set('ordena:alerta-som', 'on'); expect(loadSoundPrefs().repeat).toBe('until')
    store.set('ordena:alerta-som', 'off'); store.set('ordena:alerta-repeticao', '2')
    expect(loadSoundPrefs().repeat).toBe('2'); expect(store.has('ordena:alerta-som')).toBe(false)
  })
  it('salva toque e repetição; valores inválidos são ignorados', () => {
    saveSoundPrefs({ tone: 'urgente', repeat: '3' })
    expect(loadSoundPrefs()).toEqual({ tone: 'urgente', repeat: '3' })
    store.set('ordena:alerta-toque', 'buzina'); store.set('ordena:alerta-repeticao', '9')
    expect(loadSoundPrefs()).toEqual({ tone: 'duplo', repeat: 'until' })
  })
  it('ligar de novo volta à última repetição escolhida', () => {
    saveSoundPrefs({ repeat: '2' }); setSoundEnabled(false); expect(soundEnabled()).toBe(false)
    setSoundEnabled(true); expect(loadSoundPrefs().repeat).toBe('2')
  })
  it('4 toques curtos (até ~1,1 s) e 5 opções de repetição', () => {
    expect(TONES.map((t) => t.value)).toEqual(['suave', 'cozinha', 'duplo', 'urgente'])
    expect(REPEATS.map((t) => t.value)).toEqual(['off', '1', '2', '3', 'until'])
    for (const t of TONES) {
      const end = Math.max(...TONE_NOTES[t.value].map((n) => n.t + n.d))
      expect(end).toBeLessThanOrEqual(1.1)
      expect(TONE_NOTES[t.value].every((n) => n.v > 0 && n.v <= 0.4)).toBe(true)
    }
  })
})

describe('sem toque duplicado', () => {
  const T = 1_000_000
  it('pedido novo toca na hora; a mesma lista não toca de novo (recarga do tempo real)', () => {
    let d = decideAlert({}, [id(1)], '1', T, true)
    expect(d.ring).toBe(true)
    for (let i = 1; i <= 5; i++) { d = decideAlert(d.log, [id(1)], '1', T + i * REPEAT_MS, true); expect(d.ring).toBe(false) }
  })
  it('vários pedidos novos de uma vez = 1 toque', () => {
    const d = decideAlert({}, [id(1), id(2), id(3)], 'until', T, true)
    expect(d.ring).toBe(true); expect(Object.keys(d.log)).toHaveLength(3)
  })
  it('pedido que sai da lista (confirmado em outro aparelho) não faz tocar', () => {
    const a = decideAlert({}, [id(1), id(2)], 'until', T, true)
    expect(decideAlert(a.log, [id(2)], 'until', T + 1000, true).ring).toBe(false)
  })
  it('segundo pedido novo toca, o primeiro não repete antes do intervalo', () => {
    const a = decideAlert({}, [id(1)], 'until', T, true)
    const b = decideAlert(a.log, [id(1), id(2)], 'until', T + 5000, true)
    expect(b.ring).toBe(true); expect(b.ids).toEqual([id(2)])
  })
  it('respeita 1x, 2x e 3x; "até aceitar" segue repetindo; desligado nunca toca', () => {
    for (const [r, want] of [['1', 1], ['2', 2], ['3', 3], ['until', 10]] as const) {
      let log: AnnounceLog = {}; let n = 0
      for (let i = 0; i < 10; i++) { const d = decideAlert(log, [id(1)], r, T + i * REPEAT_MS, true); log = d.log; if (d.ring) n++ }
      expect([r, n]).toEqual([r, want])
    }
    expect(decideAlert({}, [id(1)], 'off', T, true).ring).toBe(false)
  })
  it('com o som bloqueado a tentativa não conta; ao liberar, toca na hora', () => {
    const a = decideAlert({}, [id(1)], '1', T, false)
    expect(a.ring).toBe(true); expect(a.log[id(1)].n).toBe(0)
    expect(decideAlert(a.log, [id(1)], '1', T + 1000, false).ring).toBe(false)
    const b = decideAlert(a.log, [id(1)], '1', T + 1000, true)
    expect(b.ring).toBe(true); expect(b.log[id(1)].n).toBe(1)
    expect(decideAlert(b.log, [id(1)], '1', T + 99 * REPEAT_MS, true).ring).toBe(false)
  })
  it('registro saneado: ids inválidos, vencidos ou corrompidos somem', () => {
    const log = cleanLog({ [id(1)]: { n: 1, at: T }, lixo: { n: 1, at: T }, [id(2)]: { n: 'x', at: T }, [id(3)]: { n: 1, at: T - ANNOUNCED_TTL_MS - 1 } }, T)
    expect(Object.keys(log)).toEqual([id(1)])
    expect(cleanLog('quebrado', T)).toEqual({})
    store.set('ordena:pedidos-anunciados:t1', '{quebrado'); expect(loadAnnounced('t1', T)).toEqual({})
  })
})

describe('trava entre abas', () => {
  it('só uma aba por vez; a trava vence sozinha', () => {
    expect(tryLock('t1', 'aba-a', 1000)).toBe(true)
    expect(tryLock('t1', 'aba-b', 1500)).toBe(false)
    expect(tryLock('t1', 'aba-a', 1600)).toBe(true)
    expect(tryLock('t1', 'aba-b', 5000)).toBe(true)
    expect(tryLock('t2', 'aba-a', 5000)).toBe(true) // lojas separadas
  })
  it('sem localStorage (ou com erro) não trava nem quebra', () => {
    delete (globalThis as { localStorage?: Storage }).localStorage
    expect(tryLock('t1', 'a', 1)).toBe(true)
    expect(tryLock('t1', 'b', 2)).toBe(true)
    expect(loadSoundPrefs()).toEqual({ tone: 'duplo', repeat: 'until' })
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } } as unknown as Storage
    expect(tryLock('t1', 'a', 1)).toBe(true)
    expect(loadSoundPrefs()).toEqual({ tone: 'duplo', repeat: 'until' })
  })
  it('alertTick: duas abas com som liberado, o mesmo pedido toca 1 vez só', async () => {
    const events: { played: boolean; tone: string }[] = []
    const w = new EventTarget() as EventTarget & { AudioContext?: unknown }
    class FakeCtx { state = 'suspended'; currentTime = 0; destination = {}
      async resume() { this.state = 'running' }
      createOscillator() { return { type: '', frequency: { value: 0 }, connect: (x: unknown) => x, start() {}, stop() {} } }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: unknown) => x } } }
    w.AudioContext = FakeCtx
    ;(globalThis as unknown as { window: unknown }).window = w
    ;(globalThis as unknown as { CustomEvent: unknown }).CustomEvent ??= class extends Event { detail: unknown; constructor(t: string, i?: { detail?: unknown }) { super(t); this.detail = i?.detail } }
    w.addEventListener('ordena:alert-sound', (e) => events.push((e as CustomEvent).detail))
    const { unlockSound } = await import('./newOrderAlert')
    expect(await unlockSound()).toBe(true)
    const prefs = { tone: 'cozinha', repeat: '1' } as const
    const a = { log: {} }, b = { log: {} }
    const t0 = 2_000_000
    alertTick({ tenantId: 't1', tab: 'A', unseen: [id(9)], prefs, now: t0, local: a })
    alertTick({ tenantId: 't1', tab: 'B', unseen: [id(9)], prefs, now: t0 + 10, local: b }) // travada pela A
    alertTick({ tenantId: 't1', tab: 'B', unseen: [id(9)], prefs, now: t0 + 3000, local: b }) // já anunciado
    alertTick({ tenantId: 't1', tab: 'A', unseen: [id(9)], prefs, now: t0 + 60000, local: a })
    expect(events).toEqual([{ played: true, tone: 'cozinha' }])
    delete (globalThis as { window?: unknown }).window
  })
})
