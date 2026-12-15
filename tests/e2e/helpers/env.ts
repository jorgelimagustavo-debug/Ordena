// Ambiente dos testes: só variáveis e arquivos fora do git. Nenhuma chave, senha ou token no código.
import fs from 'node:fs'

/** Lê um arquivo KEY=VALUE (ex.: .env.local, já ignorado pelo git). Arquivo ausente = objeto vazio. */
export function readEnvFile(file: string | URL): Record<string, string> {
  if (!fs.existsSync(file)) return {}
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
}

const fileEnv = readEnvFile(process.env.ENV_FILE ?? new URL('../../../.env.local', import.meta.url))
const pick = (k: string) => process.env[k] ?? fileEnv[k]

export const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
/** URL do Supabase e chave PÚBLICA (publishable) que o próprio app usa no navegador. */
export const SUPABASE_URL = pick('VITE_SUPABASE_URL') ?? ''
export const SUPABASE_KEY = pick('VITE_SUPABASE_PUBLISHABLE_KEY') ?? pick('VITE_SUPABASE_ANON_KEY') ?? ''

/** Local = app servido na própria máquina (vite preview); a prévia de link depende da função da Vercel e não existe aí. */
export const isLocalBase = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL)
export const isLocalSupabase = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SUPABASE_URL)

/** Chave publishable/anon nunca é a service_role: recusa qualquer coisa que pareça chave administrativa. */
export function assertPublicKey(key = SUPABASE_KEY) {
  if (!key) throw new Error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY (ENV_FILE ou variáveis de ambiente).')
  if (/^sb_secret_/.test(key)) throw new Error('Chave administrativa recusada: os testes usam só a chave pública.')
  const parts = key.split('.')
  if (parts.length === 3) {
    const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role
    if (role !== 'anon') throw new Error(`Chave com papel "${role}" recusada: os testes usam só a chave pública (anon).`)
  }
}
