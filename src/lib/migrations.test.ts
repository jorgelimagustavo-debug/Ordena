// Convenção de numeração das migrations (pente-fino, Etapa 2). Regra em scripts/migrations.mjs; doc em docs/MIGRATIONS.md.
import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkMigrations, nextMigration, nextVersion, parseMigration, RESERVED, type Migration } from '../../scripts/migrations.mjs'

const files: string[] = readdirSync(new URL('../../supabase/migrations', import.meta.url)).filter((f) => f.endsWith('.sql'))

describe('migrations do repositório', () => {
  it('todas no padrão, versões e números crescentes, sem colidir com as reservas do NEXA', () => {
    expect(checkMigrations(files)).toEqual([])
  })
  it('as reservas 0048–0050 não aparecem neste branch com outro conteúdo', () => {
    for (const r of RESERVED) {
      const here = files.map(parseMigration).filter((p): p is Migration => p?.number === r.number)
      for (const p of here) expect(p.version).toBe(r.version)
    }
  })
  it('a próxima migration vem depois da 0051 (dia seguinte à maior versão)', () => {
    expect(nextMigration(files, 'exemplo')).toBe('20270101010000_ordena_0052_exemplo.sql')
  })
})

describe('regras', () => {
  it('nextVersion vira mês e ano em UTC', () => {
    expect(nextVersion('20261231010000')).toBe('20270101010000')
    expect(nextVersion('20270228010000')).toBe('20270301010000')
    expect(nextVersion('20280228010000')).toBe('20280229010000')
  })
  it('acusa versão com a data de hoje (menor que a última) como fora de ordem', () => {
    const p = checkMigrations(['20261227010000_ordena_0047_a.sql', '20261222153000_ordena_0048_b.sql'], [])
    expect(p.join(' ')).toMatch(/fora de ordem/)
  })
  it('acusa número reutilizado de reserva', () => {
    const p = checkMigrations(['20261231010000_ordena_0049_outra.sql'])
    expect(p.join(' ')).toMatch(/número repetido 0049/)
  })
  it('acusa versão reutilizada de reserva', () => {
    expect(checkMigrations(['20261229010000_ordena_0052_x.sql']).join(' ')).toMatch(/versão repetida 20261229010000/)
  })
  it('aceita a própria migration reservada quando o NEXA for integrado', () => {
    expect(checkMigrations(['20261228010000_ordena_0048_nexa_whatsapp_ai_core.sql'])).toEqual([])
  })
  it('acusa nome fora do padrão (ex. gerado por supabase migration new)', () => {
    expect(checkMigrations(['20261222153012_minha_mudanca.sql'])[0]).toMatch(/fora do padrão/)
  })
  it('nextMigration conta as reservas e valida a descrição', () => {
    expect(nextMigration(['20261227010000_ordena_0047_a.sql'], 'b')).toBe('20261231010000_ordena_0051_b.sql')
    expect(() => nextMigration([], 'Com Espaço')).toThrow()
  })
})
