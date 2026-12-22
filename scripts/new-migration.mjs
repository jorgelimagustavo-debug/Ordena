#!/usr/bin/env node
// Cria a próxima migration seguindo docs/MIGRATIONS.md.
// Uso: node scripts/new-migration.mjs <descricao_em_snake_case>   (só cria o arquivo; não aplica nada em lugar nenhum)
import { readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkMigrations, nextMigration } from './migrations.mjs'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')
const slug = process.argv[2]
if (!slug) { console.error('Uso: node scripts/new-migration.mjs <descricao_em_snake_case>'); process.exit(2) }
const files = readdirSync(dir)
const problems = checkMigrations(files)
if (problems.length) { console.error('Corrija antes de criar outra migration:\n- ' + problems.join('\n- ')); process.exit(1) }
let name
try { name = nextMigration(files, slug) } catch (e) { console.error(e.message); process.exit(2) }
const path = join(dir, name)
if (existsSync(path)) { console.error(`Já existe: ${name}`); process.exit(1) }
const n = name.slice(22, 26)
writeFileSync(path, `-- =============================================================================\n-- ORDENA ${n} — ${slug.replace(/_/g, ' ')}\n-- =============================================================================\n\n`)
console.log(`criado supabase/migrations/${name}`)
