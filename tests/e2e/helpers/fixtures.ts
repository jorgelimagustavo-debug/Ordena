// test/expect do projeto: acrescenta o tipo de layout de cada projeto e a loja de QA (com as travas).
import { test as base, expect } from '@playwright/test'
import { assertQaStore, assertQaSlug, qaAccount, type Membership, type QaAccount } from './qa'

/** mobile = barra de atalhos + gaveta; rail = trilho de 72 px (tablet em retrato); desktop = barra lateral de 248 px. */
export type Layout = 'mobile' | 'rail' | 'desktop'
export type Qa = { slug: string; account: QaAccount; membership: Membership }

// Uma conferência por processo (worker): loja de QA, marcada como teste, da conta indicada e nunca a morge.
let checked: Promise<Qa> | null = null
function checkQa(): Promise<Qa> {
  checked ??= (async () => {
    const slug = assertQaSlug(process.env.QA_SLUG)
    const account = qaAccount('QA_OWNER_FILE')
    const { client, membership } = await assertQaStore(slug, account)
    await client.auth.signOut({ scope: 'local' })
    return { slug, account, membership }
  })()
  return checked
}

export const test = base.extend<{ layout: Layout; qa: Qa }>({
  layout: ['desktop', { option: true }],
  // Sem QA_SLUG/QA_OWNER_FILE os testes que entram numa loja são pulados (os públicos continuam rodando).
  qa: async ({}, use) => {
    base.skip(!process.env.QA_SLUG || !process.env.QA_OWNER_FILE, 'defina QA_SLUG e QA_OWNER_FILE para entrar numa loja de QA')
    await use(await checkQa())
  },
})

export { expect }
