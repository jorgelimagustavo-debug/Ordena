// Cria a preferência de pagamento no Mercado Pago para um checkout pendente do ORDENA.
// O valor vem do banco (billing_checkouts.amount), nunca do navegador.
import { handler, HttpError, json, requireUser, serviceClient, env } from '../_shared/http.ts'
import { assertSandboxAccount, checkoutLink, mp } from '../_shared/mercadopago.ts'

Deno.serve(handler(async (req) => {
  const { sb } = await requireUser(req)
  const { checkout_id } = await req.json().catch(() => ({}))
  if (typeof checkout_id !== 'string') throw new HttpError(400, 'checkout_id obrigatório')

  // Leitura com a identidade do usuário: RLS garante que ele vê este estabelecimento.
  const { data: c } = await sb.from('billing_checkouts').select('*').eq('id', checkout_id).maybeSingle()
  if (!c) throw new HttpError(404, 'Cobrança não encontrada')
  const ov = await sb.rpc('get_subscription_overview', { p_tenant: c.tenant_id })
  if (ov.error || !ov.data?.can_manage) throw new HttpError(403, 'Sem permissão para pagar a assinatura')
  if (c.status !== 'pending') throw new HttpError(409, 'Cobrança não está pendente')
  if (c.provider !== 'mercadopago' || c.is_test) throw new HttpError(409, 'Cobrança não é do Mercado Pago')
  if (c.checkout_url) return json(req, { url: c.checkout_url })

  await assertSandboxAccount() // sandbox nunca cria cobrança numa conta real
  const svc = serviceClient()
  const { data: info } = await svc.from('plan_versions').select('version, plans(name)').eq('id', c.plan_version_id).maybeSingle()
  const plan = (info?.plans as { name?: string } | null)?.name ?? 'Plano'
  const { data: tenant } = await svc.from('tenants').select('slug').eq('id', c.tenant_id).single()
  const back = `${env('APP_URL').replace(/\/$/, '')}/app/${tenant!.slug}/assinatura?retorno=mp`
  const pref = await mp<{ id: string; init_point: string; sandbox_init_point: string }>('/checkout/preferences', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': c.id },
    body: JSON.stringify({
      items: [{ id: c.plan_version_id, title: `ORDENA ${plan} (${c.billing_cycle === 'yearly' ? 'anual' : 'mensal'})`, quantity: 1,
                currency_id: c.currency ?? 'BRL', unit_price: Number(c.amount) }],
      external_reference: c.id,
      notification_url: `${env('SUPABASE_URL')}/functions/v1/mercadopago-webhook`,
      back_urls: { success: back, pending: back, failure: back },
      auto_return: 'approved',
      metadata: { ordena_checkout_id: c.id, tenant_id: c.tenant_id },
    }),
  })
  const url = await checkoutLink(pref)
  await svc.from('billing_checkouts').update({ provider_ref: pref.id, checkout_url: url }).eq('id', c.id)
  return json(req, { url })
}))
