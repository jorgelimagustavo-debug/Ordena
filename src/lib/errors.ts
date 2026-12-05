// Interpreta os erros padronizados do motor de planos/permissões.
export type EngineError =
  | { kind: 'limit_reached'; message: string; limit: string; current: number; max: number; suggestedPlan?: string | null; hint?: string }
  | { kind: 'feature_locked'; message: string; feature: string; suggestedPlan?: string | null; hint?: string }
  | { kind: 'permission_denied'; message: string }
  | { kind: 'generic'; message: string }

interface PgLikeError { code?: string; message?: string; details?: string | null; hint?: string | null }

export function parseEngineError(err: unknown): EngineError {
  const e = (err ?? {}) as PgLikeError
  const message = e.message || 'Não foi possível concluir a operação.'
  let detail: Record<string, unknown> = {}
  try { if (e.details) detail = JSON.parse(e.details) } catch { /* detalhe não-JSON */ }
  if (e.code === 'P0402' || detail.code === 'limit_reached') {
    return { kind: 'limit_reached', message, limit: String(detail.limit ?? ''), current: Number(detail.current ?? 0),
             max: Number(detail.max ?? 0), suggestedPlan: (detail.suggested_plan as string) ?? null, hint: e.hint ?? undefined }
  }
  if (e.code === 'P0403' || detail.code === 'feature_locked') {
    return { kind: 'feature_locked', message, feature: String(detail.feature ?? ''),
             suggestedPlan: (detail.suggested_plan as string) ?? null, hint: e.hint ?? undefined }
  }
  if (e.code === '42501') {
    const rls = /row-level security/i.test(message)
    return { kind: 'permission_denied', message: rls ? 'Ação não permitida para o seu perfil ou plano.' : message }
  }
  return { kind: 'generic', message }
}

export function errorMessage(err: unknown): string {
  const p = parseEngineError(err)
  if (p.kind === 'limit_reached' || p.kind === 'feature_locked') return [p.message, p.hint].filter(Boolean).join(' ')
  return p.message
}
