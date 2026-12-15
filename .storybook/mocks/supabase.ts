// Substitui src/lib/supabase.ts SÓ no Storybook: nenhuma chave, nenhuma URL, nenhuma chamada de rede.
// Qualquer consulta devolve o mesmo formato do supabase-js com um erro explicativo.
const offline = { data: null, error: { message: 'Storybook não conecta ao Supabase (dados de exemplo).', code: 'storybook' } }

type Chain = PromiseLike<typeof offline> & { [k: string]: (...args: unknown[]) => Chain }
function chain(): Chain {
  const target = { then: (ok: (v: typeof offline) => unknown) => Promise.resolve(offline).then(ok) }
  return new Proxy(target, { get: (t, k) => (k === 'then' ? t.then : () => chain()) }) as unknown as Chain
}

export const supabaseConfigured = false

export const supabase = {
  from: (..._args: unknown[]) => chain(),
  rpc: (..._args: unknown[]) => chain(),
  channel: () => ({ on() { return this }, subscribe() { return this } }),
  removeChannel: () => Promise.resolve('ok'),
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: p } }) }) },
  auth: {
    getSession: () => Promise.resolve({ data: { session: null }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: () => Promise.resolve({ error: null }),
  },
}

export function publicAssetUrl(path?: string | null): string | null {
  return path ?? null
}
