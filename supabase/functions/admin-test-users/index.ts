// Cria contas de teste (uma por papel) em um estabelecimento de TESTE, para validar permissões.
// Somente administradores da plataforma. Senhas aleatórias, devolvidas uma única vez ao chamador.
import { handler, HttpError, json, requireUser, serviceClient } from '../_shared/http.ts'

const ROLES = ['manager', 'attendant', 'kitchen', 'courier'] as const

Deno.serve(handler(async (req) => {
  const { sb } = await requireUser(req)
  const ctx = await sb.rpc('get_my_context')
  if (!ctx.data?.platform_role) throw new HttpError(403, 'Somente administradores da plataforma')
  const { tenant_id } = await req.json().catch(() => ({}))
  if (typeof tenant_id !== 'string') throw new HttpError(400, 'tenant_id obrigatório')

  const svc = serviceClient()
  const { data: t } = await svc.from('tenants').select('id, slug, is_test').eq('id', tenant_id).maybeSingle()
  if (!t?.is_test) throw new HttpError(403, 'Somente estabelecimentos de teste')

  const out: { role: string; email: string; password: string }[] = []
  for (const role of ROLES) {
    const email = `teste-${role}-${t.slug}@example.com`.toLowerCase()
    const password = crypto.randomUUID().replace(/-/g, '').slice(0, 16) + 'Aa1!'
    const created = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Teste ${role}`, is_test: true } })
    let userId = created.data.user?.id
    if (!userId) {
      // já existe: redefine a senha para devolver uma credencial válida
      const { data } = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 })
      userId = data.users.find((u) => u.email === email)?.id
      if (!userId) throw new HttpError(500, `Falha ao criar ${email}`)
      await svc.auth.admin.updateUserById(userId, { password })
    }
    const r = await svc.rpc('service_add_test_member', { p_tenant: tenant_id, p_user: userId, p_role_key: role, p_name: `Teste ${role}` })
    if (r.error) throw new HttpError(400, `${role}: ${r.error.message}`)
    out.push({ role, email, password })
  }
  return json(req, { users: out, note: 'Guarde as senhas agora; elas não são armazenadas em texto.' })
}))
