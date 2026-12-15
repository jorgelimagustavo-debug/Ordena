// Verificações nomeadas: cada uma vira um passo no relatório e conta no total "N/M verificações aprovadas",
// como na bateria antiga (o ok() repetido em 20 scripts). Falha não interrompe o teste (expect.soft), como antes.
import { expect, test } from '@playwright/test'

export const CHECK_PREFIX = '✓ '

type Cond = boolean | null | undefined | Promise<boolean | null | undefined>

/** check('nome', condição, detalhe?) — o detalhe aparece só quando falha. */
export async function check(name: string, cond: Cond | (() => Cond), detail?: unknown | (() => unknown)) {
  await test.step(CHECK_PREFIX + name, async () => {
    const value = await (typeof cond === 'function' ? cond() : cond)
    const extra = value ? '' : typeof detail === 'function' ? await (detail as () => unknown)() : detail
    expect.soft(!!value, extra === undefined || extra === '' ? name : `${name} — ${String(extra).slice(0, 400)}`).toBe(true)
  }, { box: true })
}

/** Repete fn até devolver algo "verdadeiro" ou o tempo acabar (devolve null). Para esperas de dados do servidor. */
export async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 15_000, every = 250): Promise<T | null> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => null)
    if (v) return v as T
    if (Date.now() > end) return null
    await new Promise((r) => setTimeout(r, every))
  }
}

/** Texto em uma linha só (para comparar conteúdo de cartões e listas). */
export const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
