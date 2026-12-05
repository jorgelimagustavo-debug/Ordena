// Convida por e-mail um funcionário que ainda não tem conta e o vincula ao estabelecimento.
// A permissão (employees.manage + plano) é checada ANTES de enviar qualquer convite,
// e o vínculo final passa por add_member (limites e regras do motor) com a identidade do chamador.
import { handler, HttpError, json, requireUser, serviceClient, env } from '../_shared/http.ts'

Deno.serve(handler(async (req) => {
  const { sb, user } = await requireUser(req)
  const { tenant_id, email, role_id, display_name } = await req.json().catch(() => ({}))
  if (typeof tenant_id !== 'string' || typeof role_id !== 'string' || typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new HttpError(400, 'Dados inválidos')

  const perms = await sb.rpc('get_my_permissions', { p_tenant: tenant_id })
  const ents = await sb.rpc('get_my_entitlements', { p_tenant: tenant_id })
  const has = (perms.data as string[] | null)?.includes('employees.manage')
  const feat = (ents.data as { feature_key: string; enabled: boolean; limit_value: number | null; used: number }[] | null) ?? []
  const emp = feat.find((f) => f.feature_key === 'employee_management')
  const lim = feat.find((f) => f.feature_key === 'max_employees')
  if (!has || !emp?.enabled) throw new HttpError(403, 'Sem permissão para gerenciar a equipe neste plano')
  if (lim && (!lim.enabled || (lim.limit_value !== null && lim.used >= lim.limit_value))) throw new HttpError(402, 'Limite de funcionários do plano atingido')

  const svc = serviceClient()
  const inv = await svc.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
    redirectTo: `${env('APP_URL').replace(/\/$/, '')}/entrar`, data: { full_name: display_name ?? null },
  })
  if (inv.error || !inv.data.user) throw new HttpError(409, 'Não foi possível convidar este e-mail')
  const r = await svc.rpc('service_add_member', { p_tenant: tenant_id, p_actor: user.id, p_user: inv.data.user.id, p_role: role_id, p_name: display_name || null })
  if (r.error) throw new HttpError(400, r.error.message)
  return json(req, { member_id: r.data })
}))
