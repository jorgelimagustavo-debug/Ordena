// CORS das Edge Functions (pente-fino, Etapa 2): regra pura de supabase/functions/_shared/origins.ts.
import { describe, expect, it } from 'vitest'
import { allowedOrigin, normalizeOrigin, originPolicy, policyWarnings } from '../../supabase/functions/_shared/origins'

const PROD = 'https://ordenaapp.com.br,https://www.ordenaapp.com.br,https://ordena-eosin.vercel.app'

describe('APP_ORIGINS', () => {
  it('valor documentado de produção: as três origens, sem avisos', () => {
    const p = originPolicy(PROD, 'https://ordenaapp.com.br')
    expect(p).toEqual({ list: ['https://ordenaapp.com.br', 'https://www.ordenaapp.com.br', 'https://ordena-eosin.vercel.app'], wildcard: false, invalid: [], source: 'APP_ORIGINS' })
    expect(policyWarnings(p)).toEqual([])
  })
  it('devolve a origem de quem pediu quando ela está na lista', () => {
    const p = originPolicy(PROD, null)
    expect(allowedOrigin(p, 'https://www.ordenaapp.com.br')).toBe('https://www.ordenaapp.com.br')
    expect(allowedOrigin(p, 'https://ordena-eosin.vercel.app')).toBe('https://ordena-eosin.vercel.app')
  })
  it('origem desconhecida, ausente ou parecida não é ecoada (o navegador recusa)', () => {
    const p = originPolicy(PROD, null)
    for (const o of ['https://evil.example', 'https://ordenaapp.com.br.evil.example', 'http://ordenaapp.com.br', 'null', '', null, undefined]) {
      expect(allowedOrigin(p, o)).toBe('https://ordenaapp.com.br')
    }
  })
  it('normaliza barra final, caminho, espaços e maiúsculas (erro comum de configuração)', () => {
    const p = originPolicy(' https://OrdenaApp.com.br/ , https://www.ordenaapp.com.br/entrar ,', null)
    expect(p.list).toEqual(['https://ordenaapp.com.br', 'https://www.ordenaapp.com.br'])
    expect(allowedOrigin(p, 'https://ordenaapp.com.br')).toBe('https://ordenaapp.com.br')
  })
  it('descarta itens inválidos e avisa no log', () => {
    const p = originPolicy('ordenaapp.com.br,ftp://x.com,https://user:senha@x.com,https://ok.example', null)
    expect(p.list).toEqual(['https://ok.example'])
    expect(p.invalid).toEqual(['ordenaapp.com.br', 'ftp://x.com', 'https://user:senha@x.com'])
    expect(policyWarnings(p)[0]).toMatch(/itens ignorados/)
  })
  it('sem APP_ORIGINS, limita à origem de APP_URL (antes ficava aberto para qualquer origem)', () => {
    const p = originPolicy('', 'https://ordenaapp.com.br/')
    expect(p.source).toBe('APP_URL')
    expect(allowedOrigin(p, 'https://evil.example')).toBe('https://ordenaapp.com.br')
    expect(allowedOrigin(p, 'https://ordenaapp.com.br')).toBe('https://ordenaapp.com.br')
    expect(policyWarnings(p)).toEqual(['APP_ORIGINS vazio: CORS limitado à origem de APP_URL'])
  })
  it('APP_ORIGINS só com lixo também cai para APP_URL', () => {
    expect(originPolicy('ordenaapp.com.br', 'https://ordenaapp.com.br').source).toBe('APP_URL')
  })
  it('sem nenhum dos dois: "*" como antes, com aviso', () => {
    const p = originPolicy(undefined, undefined)
    expect(allowedOrigin(p, 'https://qualquer.example')).toBe('*')
    expect(policyWarnings(p)).toEqual(['APP_ORIGINS e APP_URL vazios: CORS aberto para qualquer origem (*)'])
  })
  it('"*" explícito continua aberto (compatibilidade), com aviso', () => {
    const p = originPolicy('*', 'https://ordenaapp.com.br')
    expect(allowedOrigin(p, 'https://x.example')).toBe('*')
    expect(policyWarnings(p)).toEqual(['APP_ORIGINS contém "*": CORS aberto para qualquer origem'])
  })
  it('normalizeOrigin mantém porta e esquema', () => {
    expect(normalizeOrigin('http://localhost:5173/')).toBe('http://localhost:5173')
    expect(normalizeOrigin('https://a.example:443')).toBe('https://a.example')
    expect(normalizeOrigin('javascript:alert(1)')).toBeNull()
  })
})
