// Resolve 'npm:@supabase/supabase-js' (sintaxe Deno) para o pacote instalado no projeto.
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const req = createRequire(new URL('../../package.json', import.meta.url))
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('npm:@supabase/supabase-js')) return { url: pathToFileURL(req.resolve('@supabase/supabase-js')).href, shortCircuit: true }
  return next(spec, ctx)
}
