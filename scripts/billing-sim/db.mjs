// Executa SQL no Postgres local de testes (o mesmo de scripts/db-test.sh) com o papel/usuário de cada requisição.
import { spawnSync } from 'node:child_process'
const ENV = { ...process.env, PGHOST: '/var/tmp/ordena-sock', PGPORT: '54329', PGUSER: 'postgres', PGDATABASE: 'ordena_test' }
export function sql(query, { role = null, uid = '' } = {}) {
    const pre = role ? `select set_config('request.jwt.claim.sub', '${uid}', true); select set_config('request.jwt.claim.role', '${role}', true); set local role ${role};` : ''
  const input = `\\set VERBOSITY verbose\nbegin;\n${pre}\n${query};\ncommit;\n`
  const r = spawnSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-q'], { input, env: ENV, encoding: 'utf8' })
  if (r.status !== 0) {
    const m = /ERROR:\s+([0-9A-Z]{5}):\s*(.*)/.exec(r.stderr) ?? [null, 'XX000', r.stderr.trim()]
    const e = new Error(m[2]); e.code = m[1]; throw e
  }
  const lines = r.stdout.split('\n').filter((l) => l !== 'SET'); while (lines.length && lines.at(-1) === '') lines.pop(); const last = lines.at(-1) ?? ''
  if (last === '') return null
  try { return JSON.parse(last) } catch { return last }
}
export const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`
