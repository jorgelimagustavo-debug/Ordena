// Origens aceitas no CORS das Edge Functions (puro, sem Deno: testado no vitest em src/lib/origins.test.ts).
//
// APP_ORIGINS: lista separada por vírgula, ex. "https://ordenaapp.com.br,https://www.ordenaapp.com.br".
//  - cada item é normalizado para a origem exata que o navegador envia (esquema + host + porta, minúsculas, sem
//    barra nem caminho); itens que não são URL http(s) são descartados e aparecem em `invalid` (vão para o log);
//  - "*" explícito continua significando "qualquer origem" (compatibilidade), e é sinalizado como aviso.
// Sem APP_ORIGINS válido: usa a origem de APP_URL (o próprio app). Sem nenhum dos dois: "*" com aviso, como antes.

export interface OriginPolicy { list: string[]; wildcard: boolean; invalid: string[]; source: 'APP_ORIGINS' | 'APP_URL' | 'none' }

export function normalizeOrigin(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (u.username || u.password) return null
    return u.origin
  } catch { return null }
}

export function originPolicy(appOrigins: string | undefined | null, appUrl: string | undefined | null): OriginPolicy {
  const items = (appOrigins ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const wildcard = items.includes('*')
  const invalid: string[] = []
  const list: string[] = []
  for (const it of items) {
    if (it === '*') continue
    const o = normalizeOrigin(it)
    if (o) { if (!list.includes(o)) list.push(o) } else invalid.push(it)
  }
  if (list.length || wildcard) return { list, wildcard, invalid, source: 'APP_ORIGINS' }
  const fromUrl = normalizeOrigin(appUrl ?? '')
  if (fromUrl) return { list: [fromUrl], wildcard: false, invalid, source: 'APP_URL' }
  return { list: [], wildcard: true, invalid, source: 'none' }
}

/** Valor de Access-Control-Allow-Origin para a origem da requisição. Fora da lista, devolve a primeira origem
 *  permitida: o navegador então recusa a resposta (o servidor não precisa conhecer o domínio de quem pediu). */
export function allowedOrigin(policy: OriginPolicy, requestOrigin: string | null | undefined): string {
  if (policy.wildcard) return '*'
  const o = normalizeOrigin(requestOrigin ?? '')
  return o && policy.list.includes(o) ? o : policy.list[0]
}

/** Avisos para o log da função (sem valores secretos: só nomes e origens, que são públicas). */
export function policyWarnings(p: OriginPolicy): string[] {
  const w: string[] = []
  if (p.invalid.length) w.push(`APP_ORIGINS: itens ignorados por não serem origens http(s) válidas: ${p.invalid.join(', ')}`)
  if (p.source === 'APP_URL') w.push('APP_ORIGINS vazio: CORS limitado à origem de APP_URL')
  if (p.source === 'none') w.push('APP_ORIGINS e APP_URL vazios: CORS aberto para qualquer origem (*)')
  else if (p.wildcard) w.push('APP_ORIGINS contém "*": CORS aberto para qualquer origem')
  return w
}
