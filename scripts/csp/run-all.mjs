// Uso: npm run build && node scripts/csp/serve.mjs dist &   então  PW_ROOT=... node scripts/csp/run-all.mjs <pasta-das-capturas>
// Roda todos os testes de tela (scripts/ui-mock/*.mjs) e o scripts/csp/flows.mjs com o cabeçalho
// Content-Security-Policy-Report-Only do vercel.json aplicado (scripts/csp/preload.mjs) e lista as violações.
// Sai com erro se houver qualquer violação. O resultado de cada teste de tela é mostrado como está (inclusive
// falhas que já existiam antes da CSP), para comparar com o mesmo teste sem a CSP.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const OUT = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'csp-')))
fs.mkdirSync(OUT, { recursive: true })
const scripts = [...fs.readdirSync(path.join(root, 'scripts/ui-mock')).filter((f) => f.endsWith('.mjs')).sort().map((f) => `scripts/ui-mock/${f}`), 'scripts/csp/flows.mjs']
const rows = []
let total = 0
for (const s of scripts) {
  const json = path.join(OUT, `${path.basename(s, '.mjs')}.csp.json`)
  const r = spawnSync(process.execPath, ['--import', './scripts/csp/preload.mjs', s, OUT], {
    cwd: root, env: { ...process.env, CSP_OUT: json }, encoding: 'utf8', timeout: 600_000 })
  const out = `${r.stdout}\n${r.stderr}`
  const st = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : { documents: 0, violations: [{ via: 'runner', text: 'sem resultado' }] }
  const passed = (out.match(/^\s*✔/gm) ?? []).length, failed = (out.match(/^\s*✘/gm) ?? []).length
  rows.push({ s, code: r.status, passed, failed, docs: st.documents, v: st.violations, fails: out.split('\n').filter((l) => /^\s*✘/.test(l)).map((l) => l.trim().slice(0, 140)) })
  total += st.violations.length
}
for (const r of rows) {
  console.log(`${r.v.length ? '✘' : '✔'} ${r.s}: ${r.docs} páginas com CSP, ${r.v.length} violação(ões); teste: ${r.passed} ok, ${r.failed} falha(s) (saída ${r.code})`)
  for (const f of r.fails) console.log(`     teste: ${f}`)
  for (const v of r.v.slice(0, 10)) console.log('     CSP:', JSON.stringify(v))
}
console.log(total ? `\nFALHOU: ${total} violação(ões) de CSP` : `\nOK: nenhuma violação de CSP em ${rows.length} testes (${rows.reduce((a, r) => a + r.docs, 0)} páginas)`)
process.exit(total ? 1 : 0)
