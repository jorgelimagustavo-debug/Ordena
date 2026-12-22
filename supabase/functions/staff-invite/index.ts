// Convida por e-mail um funcionário que ainda não tem conta e o vincula ao estabelecimento.
// A permissão (employees.manage + plano) é checada ANTES de enviar qualquer convite,
// e o vínculo final passa por add_member (limites e regras do motor) com a identidade do chamador.
// Pente-fino S6 (migration 0052):
//  * limite de 10 convites por hora e 30 por dia por estabelecimento, reservado no banco antes do envio
//    (protege a cota de e-mails do projeto, que também serve à confirmação de cadastro e à recuperação de senha);
//  * se o vínculo falhar depois do convite, a conta recém-criada é apagada — só quando o banco confirma que foi
//    criada por este convite, nunca entrou e não tem vínculo com loja nenhuma. Assim o e-mail pode ser convidado de novo.
import { handler, HttpError, json, requireUser, serviceClient, env, cors } from '../_shared/http.ts'

type Reserve = { allowed: boolean; reservation_id?: string; reason?: 'hour' | 'day'; limit?: number; retry_after?: number }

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
  // vaga de convite (o banco confere de novo a permissão e conta por estabelecimento)
  const rs = await svc.rpc('service_reserve_staff_invite', { p_tenant: tenant_id, p_actor: user.id })
  if (rs.error) throw new HttpError(rs.error.code === '42501' ? 403 : 400, 'Sem permissão para convidar nesta loja')
  const slot = rs.data as Reserve
  if (!slot.allowed) {
    const wait = Math.max(1, Math.ceil(slot.retry_after ?? 60))
    const per = slot.reason === 'day' ? 'por dia' : 'por hora'
    return new Response(JSON.stringify({ error: `Limite de convites desta loja atingido (${slot.limit} ${per}). Tente de novo mais tarde.`, retry_after: wait }),
      { status: 429, headers: { ...cors(req), 'Content-Type': 'application/json', 'Retry-After': String(wait), 'Access-Control-Expose-Headers': 'Retry-After' } })
  }
  const finish = (u: string | null, outcome: 'linked' | 'failed' | 'rolled_back') =>
    svc.rpc('service_finish_staff_invite', { p_reservation: slot.reservation_id, p_user: u, p_outcome: outcome })

  const inv = await svc.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
    redirectTo: `${env('APP_URL').replace(/\/$/, '')}/entrar`, data: { full_name: display_name ?? null },
  })
  if (inv.error || !inv.data.user) {
    await finish(null, 'failed')
    throw new HttpError(409, 'Não foi possível convidar este e-mail')
  }
  const invited = inv.data.user.id
  const r = await svc.rpc('service_add_member', { p_tenant: tenant_id, p_actor: user.id, p_user: invited, p_role: role_id, p_name: display_name || null })
  if (r.error) {
    // vínculo falhou: desfaz a conta criada agora, se o banco confirmar que é seguro
    const chk = await finish(invited, 'rolled_back')
    if (chk.data === true) {
      const del = await svc.auth.admin.deleteUser(invited)
      if (del.error) console.error('staff-invite: não foi possível desfazer a conta convidada', del.error.message)
    }
    throw new HttpError(400, r.error.message)
  }
  await finish(invited, 'linked')
  return json(req, { member_id: r.data })
}))
