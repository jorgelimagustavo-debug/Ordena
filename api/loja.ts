// Prévia do link por loja (etapa 4). A Vercel reescreve /:slug para cá (vercel.json).
// Serve o mesmo index.html do app com título, descrição, imagem e JSON-LD da loja no <head>.
// Qualquer falha (loja inexistente, tempo esgotado, erro) devolve o index.html original: o app segue igual.
// Só lê a vitrine pública (get_storefront, chave publicável); não grava nada.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildStoreMeta, injectStoreMeta, isStoreSlug } from '../src/lib/storeMeta.js'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? ''
const SUPABASE_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''

let cachedHtml: string | null = null
async function baseHtml(origin: string): Promise<string> {
  if (cachedHtml) return cachedHtml
  try {
    cachedHtml = await readFile(path.join(process.cwd(), 'dist', 'index.html'), 'utf8')
  } catch {
    const r = await fetch(`${origin}/index.html`, { signal: AbortSignal.timeout(3000) })
    if (!r.ok) throw new Error(`index.html ${r.status}`)
    cachedHtml = await r.text()
  }
  return cachedHtml
}

const html = (body: string, cache: string, extra: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, ...extra } })

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const origin = `${url.protocol}//${url.host}`
  const slug = (url.searchParams.get('slug') ?? '').toLowerCase()
  let page: string
  try {
    page = await baseHtml(origin)
  } catch {
    return Response.redirect(`${origin}/`, 302)
  }
  if (!isStoreSlug(slug) || !SUPABASE_URL || !SUPABASE_KEY) return html(page, 'public, max-age=0, s-maxage=60', { 'x-ordena-preview': 'skip' })
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_storefront`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_slug: slug }),
      signal: AbortSignal.timeout(2500),
    })
    if (!r.ok) throw new Error(`get_storefront ${r.status}`)
    const meta = buildStoreMeta(await r.json(), { origin, supabaseUrl: SUPABASE_URL })
    if (!meta) return html(page, 'public, max-age=0, s-maxage=60', { 'x-ordena-preview': 'none' })
    return html(injectStoreMeta(page, meta), 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400', { 'x-ordena-preview': 'store' })
  } catch {
    return html(page, 'public, max-age=0, s-maxage=15', { 'x-ordena-preview': 'error' })
  }
}

export const HEAD = GET
