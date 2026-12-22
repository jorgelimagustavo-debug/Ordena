// Convenção de numeração das migrations do ORDENA (docs/MIGRATIONS.md). Puro: usado pelo
// scripts/new-migration.mjs e pelo teste src/lib/migrations.test.ts.
//
// Nome: <versão>_ordena_<NNNN>_<descricao>.sql
//  - versão: 14 dígitos no FORMATO de data (AAAAMMDDhhmmss), mas é um CONTADOR, não a data do dia: a próxima é
//    sempre o dia seguinte à maior versão existente ou reservada, às 01:00:00 (ex. 20261231010000 → 20270101010000).
//    Nunca use a data de hoje nem `supabase migration new` sem renomear: as versões já estão à frente do calendário
//    e uma versão menor que a última entra fora de ordem (o `supabase db push` recusa ou aplica na ordem errada).
//  - NNNN: número sequencial, sem buracos, contando as reservas.

/** Migrations já numeradas em branches ainda não integrados ao main. Não reutilizar esses números nem versões. */
export const RESERVED = [
  { number: 48, version: '20261228010000', branch: 'feat/nexa-wave-3', name: 'nexa_whatsapp_ai_core' },
  { number: 49, version: '20261229010000', branch: 'feat/nexa-wave-3', name: 'nexa_inbox_orders' },
  { number: 50, version: '20261230010000', branch: 'feat/nexa-wave-3', name: 'nexa_highlight' },
]

const NAME = /^(\d{14})_ordena_(\d{4})_([a-z0-9_]+)\.sql$/

export function parseMigration(file) {
  const m = NAME.exec(file)
  return m ? { file, version: m[1], number: Number(m[2]), name: m[3] } : null
}

/** Dia seguinte a uma versão, às 01:00:00, em UTC (sem depender do fuso da máquina). */
export function nextVersion(version) {
  const d = new Date(Date.UTC(+version.slice(0, 4), +version.slice(4, 6) - 1, +version.slice(6, 8) + 1))
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}010000`
}

/** Problemas na lista de migrations (vazia = tudo certo). */
export function checkMigrations(files, reserved = RESERVED) {
  const problems = []
  const parsed = []
  for (const f of files) {
    if (!f.endsWith('.sql')) continue
    const p = parseMigration(f)
    if (!p) problems.push(`nome fora do padrão <versão>_ordena_<NNNN>_<descricao>.sql: ${f}`)
    else parsed.push(p)
  }
  const all = [...parsed.map((p) => ({ ...p, src: p.file })), ...reserved.map((r) => ({ ...r, src: `reserva ${r.branch} (${r.number})` }))]
  const byVersion = new Map(), byNumber = new Map()
  for (const m of all) {
    const v = byVersion.get(m.version), n = byNumber.get(m.number)
    const sameReserved = (a, b) => a.number === b.number && a.version === b.version && a.name === b.name
    if (v && !sameReserved(v, m)) problems.push(`versão repetida ${m.version}: ${v.src} e ${m.src}`)
    if (n && !sameReserved(n, m)) problems.push(`número repetido ${String(m.number).padStart(4, '0')}: ${n.src} e ${m.src}`)
    byVersion.set(m.version, m); byNumber.set(m.number, m)
  }
  const sorted = [...byVersion.values()].sort((a, b) => a.version.localeCompare(b.version))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].number <= sorted[i - 1].number)
      problems.push(`número fora de ordem: ${sorted[i].src} (${sorted[i].number}) vem depois de ${sorted[i - 1].src} (${sorted[i - 1].number}) pela versão`)
  }
  return problems
}

/** Nome da próxima migration, contando as reservas. */
export function nextMigration(files, slug, reserved = RESERVED) {
  if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('descrição: só letras minúsculas, números e _')
  const all = [...files.map(parseMigration).filter(Boolean), ...reserved]
  const maxV = all.reduce((m, x) => (x.version > m ? x.version : m), '00000000000000')
  const maxN = all.reduce((m, x) => Math.max(m, x.number), 0)
  return `${nextVersion(maxV)}_ordena_${String(maxN + 1).padStart(4, '0')}_${slug}.sql`
}
