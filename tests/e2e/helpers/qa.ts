// Contas e lojas de QA: travas de escopo e login pela API pública (mesma chave do app).
// As credenciais vêm de um arquivo JSON {email,password} FORA do repositório, indicado por variável de ambiente.
import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL, assertPublicKey } from './env'

/** Loja real que nenhum teste pode tocar (id e slug). */
export const MORGE_ID = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
export const MORGE_SLUG = 'morge'
const REPO_ROOT = path.resolve(new URL('../../..', import.meta.url).pathname)

export type QaAccount = { email: string; password: string }
export type Membership = { tenant_id: string; slug: string; name: string; is_test: boolean; [k: string]: unknown }

/** Só slugs de teste (qa-* / teste-*); a morge é recusada. */
export function assertQaSlug(slug: string | undefined): string {
  if (!slug || !/^(qa-|teste-)[a-z0-9-]+$/.test(slug) || slug === MORGE_SLUG) throw new Error(`slug fora do escopo de QA: ${slug}`)
  return slug
}

/** Lê {email,password} do arquivo apontado pela variável (ex.: QA_OWNER_FILE). O arquivo não pode estar dentro do repositório. */
export function qaAccount(envName = 'QA_OWNER_FILE'): QaAccount {
  const file = process.env[envName]
  if (!file) throw new Error(`Defina ${envName} com o caminho do JSON {email,password} da conta de QA (fora do repositório).`)
  const abs = path.resolve(file)
  if (abs.startsWith(REPO_ROOT + path.sep)) throw new Error(`${envName} aponta para dentro do repositório: credenciais ficam fora do git.`)
  const acc = JSON.parse(fs.readFileSync(abs, 'utf8')) as QaAccount
  if (!/@ordena\.test$/.test(acc.email ?? '')) throw new Error(`${envName}: só contas de QA (@ordena.test).`)
  return acc
}

/** Cliente com a chave pública, sem guardar sessão em disco. */
export function publicClient(): SupabaseClient {
  assertPublicKey()
  return createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** Entra com a conta de QA e confirma que a loja é de teste, pertence a ela e não é a morge. */
export async function assertQaStore(slug: string, acc: QaAccount): Promise<{ client: SupabaseClient; membership: Membership }> {
  assertQaSlug(slug)
  const client = publicClient()
  const { error } = await client.auth.signInWithPassword(acc)
  if (error) throw new Error(`login da conta de QA: ${error.message}`)
  const ctx = await client.rpc('get_my_context')
  const membership = (ctx.data?.memberships as Membership[] | undefined)?.find((m) => m.slug === slug)
  if (!membership || !membership.is_test || membership.tenant_id === MORGE_ID) throw new Error('a loja precisa ser de teste e pertencer à conta de QA')
  return { client, membership }
}
