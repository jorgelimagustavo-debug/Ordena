// Utilitários comuns das Edge Functions do ORDENA (Deno).
// Segredos ficam somente em variáveis de ambiente das funções — nunca no frontend.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

import { allowedOrigin, originPolicy, policyWarnings } from './origins.ts'

// Origens normalizadas (o navegador manda "https://dominio" e só aceita a resposta se for idêntica).
// Regras e alternativas (APP_URL, "*") em ./origins.ts.
const policy = originPolicy(Deno.env.get('APP_ORIGINS'), Deno.env.get('APP_URL'))
for (const w of policyWarnings(policy)) console.warn(`[cors] ${w}`)

export function cors(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(policy, req.headers.get('origin')),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
}

export function env(name: string): string {
  const v = Deno.env.get(name)
  if (!v) throw new Error(`Variável de ambiente ausente: ${name}`)
  return v
}

const url = () => env('SUPABASE_URL')
const anonKey = () => Deno.env.get('SUPABASE_ANON_KEY') ?? env('SUPABASE_PUBLISHABLE_KEY')
const serviceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? env('SUPABASE_SECRET_KEY')

/** Cliente com a identidade do usuário que chamou (RLS e funções do motor valem normalmente). */
export function userClient(req: Request): SupabaseClient {
  return createClient(url(), anonKey(), {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Cliente de serviço: usar somente depois de validar o chamador. */
export function serviceClient(): SupabaseClient {
  return createClient(url(), serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } })
}

export async function requireUser(req: Request) {
  const sb = userClient(req)
  const { data, error } = await sb.auth.getUser()
  if (error || !data.user) throw new HttpError(401, 'Não autenticado')
  return { sb, user: data.user }
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
    if (req.method !== 'POST') return json(req, { error: 'Método não permitido' }, 405)
    try {
      return await fn(req)
    } catch (e) {
      if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
      console.error(e)
      return json(req, { error: 'Erro interno' }, 500)
    }
  }
}
