// Pré-carregador dos testes de navegador (node --import). O app deve estar servido por scripts/csp/serve.mjs, que
// manda os cabeçalhos do vercel.json (inclusive a Content-Security-Policy-Report-Only) como a Vercel. Aqui só se
// coleta: páginas que chegaram com o cabeçalho e cada violação (evento `securitypolicyviolation` da página e mensagens
// de CSP do console, que pegam também o iframe de impressão). Não muda nada nos testes instrumentados; grava o
// resultado em CSP_OUT (JSON) ao terminar.
import { createRequire } from 'node:module'
import fs from 'node:fs'

const pw = createRequire(process.env.PW_ROOT ?? '/usr/local/lib/node_modules/')('playwright')
const vercel = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
export const POLICY = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy-Report-Only')?.value
if (!POLICY) throw new Error('vercel.json sem Content-Security-Policy-Report-Only')
const BASE = (process.env.BASE ?? 'http://localhost:4173').replace(/\/$/, '')
const state = { documents: 0, violations: [] }
globalThis.__cspState = state

async function instrument(ctx) {
  ctx.on('response', (r) => {
    if (r.request().resourceType() !== 'document' || !r.url().startsWith(BASE)) return
    if (r.headers()['content-security-policy-report-only'] === POLICY) state.documents++
    else state.violations.push({ via: 'runner', text: `página sem o cabeçalho esperado: ${r.url()}` })
  })
  await ctx.exposeBinding('__cspReport', (src, v) => { state.violations.push({ via: 'event', ...v }) })
  await ctx.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      try {
        window.__cspReport({ directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber,
          sample: e.sample, disposition: e.disposition, doc: location.pathname })
      } catch { /* página fechando */ }
    })
  })
  ctx.on('page', (p) => p.on('console', (m) => {
    const t = m.text()
    if (/Content Security Policy|\[Report Only\]/i.test(t)) state.violations.push({ via: 'console', text: t.slice(0, 400), doc: (() => { try { return new URL(p.url()).pathname } catch { return '' } })() })
  }))
}

const launch = pw.chromium.launch.bind(pw.chromium)
pw.chromium.launch = async (...args) => {
  const browser = await launch(...args)
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (...a) => { const ctx = await newContext(...a); await instrument(ctx); return ctx }
  // browser.newPage() cria um contexto próprio: passa pelo newContext instrumentado
  browser.newPage = async (...a) => (await browser.newContext(...a)).newPage()
  return browser
}

process.on('exit', () => {
  if (process.env.CSP_OUT) fs.writeFileSync(process.env.CSP_OUT, JSON.stringify(state, null, 1))
})
