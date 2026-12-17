// Leitura de estado da página e ações comuns (login, foco, rolagem), iguais às da bateria antiga.
import type { ElementHandle, Locator, Page } from '@playwright/test'
import type { QaAccount } from './qa'

export type Watch = { errs: string[]; writes: string[]; native: string[] }

/**
 * Observa a página: erros de JavaScript, diálogos nativos (alert/confirm) e qualquer escrita na API do banco.
 * `readRpc` lista as RPCs de leitura permitidas (ex.: get_, quote_). Diálogos nativos são recusados e registrados.
 */
export function watchPage(page: Page, opts: { readRpc?: RegExp; ignoreConsole?: RegExp; console?: boolean } = {}): Watch {
  const readRpc = opts.readRpc ?? /^get_/
  const w: Watch = { errs: [], writes: [], native: [] }
  page.on('pageerror', (e) => w.errs.push(e.message))
  if (opts.console) page.on('console', (m) => { if (m.type() === 'error' && !opts.ignoreConsole?.test(m.text())) w.errs.push(m.text()) })
  page.on('dialog', (d) => { w.native.push(d.message()); void d.dismiss() })
  page.on('request', (r) => {
    const m = /\/rest\/v1\/(rpc\/)?([^?/]+)/.exec(r.url())
    if (!m || r.method() === 'GET' || r.method() === 'OPTIONS') return
    if (m[1] && readRpc.test(m[2])) return
    w.writes.push(`${r.method()} ${r.url()}`)
  })
  return w
}

/** Login pela tela real (/entrar) e espera chegar ao painel. */
export async function loginUI(page: Page, acc: QaAccount) {
  await page.goto('/entrar')
  await page.getByLabel('E-mail').fill(acc.email)
  await page.getByLabel('Senha').fill(acc.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app\//, { timeout: 20_000 })
}

/**
 * Nome do elemento com foco (aria-label, texto ou tag). Espera uma volta do loop de eventos antes de ler:
 * ao fechar um diálogo, o Radix devolve o foco num setTimeout(0).
 */
export const active = (page: Page) => page.evaluate(async () => {
  await new Promise((r) => setTimeout(r, 0))
  const a = document.activeElement
  return (a?.getAttribute('aria-label') || a?.textContent || a?.tagName || '').trim()
})

/** O foco está dentro de um elemento com este papel (dialog, alertdialog…)? */
export const focusInside = (page: Page, role = 'dialog') => page.evaluate((r) => !!document.activeElement?.closest(`[role="${r}"]`), role)

/** Tab repetido sem sair do papel indicado (foco preso). */
export async function focusTrapped(page: Page, role: string, tabs: number, back = 0) {
  for (let i = 0; i < tabs; i++) { await page.keyboard.press('Tab'); if (!(await focusInside(page, role))) return false }
  for (let i = 0; i < back; i++) { await page.keyboard.press('Shift+Tab'); if (!(await focusInside(page, role))) return false }
  return true
}

export const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
// Rolagem do fundo pelo estilo calculado: vale para qualquer mecanismo de trava (estilo direto ou o do Radix).
export const bodyScrollLocked = (page: Page) => page.evaluate(() => getComputedStyle(document.body).overflow === 'hidden')
export const bodyScrollFree = (page: Page) => page.evaluate(() => getComputedStyle(document.body).overflow !== 'hidden')

/**
 * O elemento está fora do alcance de leitores de tela e do Tab (inert ou aria-hidden num ancestral)?
 * Com um diálogo aberto, `getByRole` não acha mais o fundo (como um leitor de tela): passe um ElementHandle
 * obtido antes de abrir o diálogo.
 */
const isIsolated = (e: Element) => !!e.closest('[inert], [aria-hidden="true"]')
export const isolated = (t: Locator | ElementHandle<Element>): Promise<boolean> => ('waitFor' in t ? t.evaluate(isIsolated) : t.evaluate(isIsolated))

/** Espera o React marcar o link como página atual (aria-current="page"). */
export async function isCurrent(loc: Locator, ms = 5_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if ((await loc.getAttribute('aria-current').catch(() => null)) === 'page') return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

/** Entradas animadas (200 ms) antes de uma captura. */
export const settle = (page: Page) => page.waitForTimeout(300)
