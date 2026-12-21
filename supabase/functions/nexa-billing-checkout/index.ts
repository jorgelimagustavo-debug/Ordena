// ORDENA NEXA: cria a preferência do Mercado Pago para uma cobrança pendente do NEXA (nexa_checkouts).
// Independente do checkout do plano principal (billing-checkout). O valor vem do banco, nunca do navegador.
// Criar a preferência NÃO libera nada: o acesso só existe depois do webhook próprio (nexa-billing-webhook)
// confirmar o pagamento na API do Mercado Pago.
import { handler, HttpError, json, requireUser, serviceClient, env } from '../_shared/http.ts'
import { assertSandboxAccount, checkoutLink, mp } from '../_shared/mercadopago.ts'
import { nexaReference } from '../_shared/nexa.ts'

Deno.serve(handler(async (req) => {
  const { sb } = await requireUser(req)
  const { checkout_id } = await req.json().catch(() => ({}))
  if (typeof checkout_id !== 'string') throw new HttpError(400, 'checkout_id obrigatório')

  // Leitura com a identidade do usuário: a RLS só mostra a cobrança a quem tem nexa.contract nesta loja.
  const { data: c } = await sb.from('nexa_checkouts').select('*').eq('id', checkout_id).maybeSingle()
  if (!c) throw new HttpError(404, 'Cobrança não encontrada')
  const ov = await sb.rpc('nexa_overview', { p_tenant: c.tenant_id })
  if (ov.error || !ov.data?.can_contract) throw new HttpError(403, 'Sem permissão para contratar o NEXA')
  if (c.status !== 'pending' || new Date(c.expires_at).getTime() <= Date.now()) throw new HttpError(409, 'Cobrança não está pendente')
  if (c.provider !== 'mercadopago' || c.is_test) throw new HttpError(409, 'Cobrança não é do Mercado Pago')
  if (c.checkout_url) return json(req, { url: c.checkout_url })

  await assertSandboxAccount() // sandbox nunca cria cobrança numa conta real
  const svc = serviceClient()
  const { data: tenant } = await svc.from('tenants').select('slug').eq('id', c.tenant_id).single()
  const back = `${env('APP_URL').replace(/\/$/, '')}/app/${tenant!.slug}/nexa?retorno=mp`
  const ref = nexaReference(c.id)
  const pref = await mp<{ id: string; init_point: string; sandbox_init_point: string }>('/checkout/preferences', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': ref },
    body: JSON.stringify({
      items: [{ id: `nexa-${c.offer_version_id}`, title: 'ORDENA NEXA (mensal)', quantity: 1, currency_id: c.currency ?? 'BRL',
                unit_price: Number(c.amount) }],
      external_reference: ref,
      notification_url: `${env('SUPABASE_URL')}/functions/v1/nexa-billing-webhook`,
      back_urls: { success: back, pending: back, failure: back },
      auto_return: 'approved',
      expiration_date_to: c.expires_at,
      metadata: { ordena_nexa_checkout_id: c.id, tenant_id: c.tenant_id },
    }),
  })
  const url = await checkoutLink(pref)
  await svc.from('nexa_checkouts').update({ provider_ref: pref.id, checkout_url: url }).eq('id', c.id).eq('status', 'pending')
  return json(req, { url })
}))
