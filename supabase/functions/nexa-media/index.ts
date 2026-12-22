// ORDENA NEXA — mídia recebida (foto/áudio) para a Central da loja, ex.: conferir um comprovante. O usuário precisa ter
// nexa.manage na loja da mensagem (conferido no banco com a identidade dele); o token do WhatsApp fica no servidor e a
// mídia não é gravada em lugar nenhum.
import { cors, serviceClient, userClient } from '../_shared/http.ts'
import { fetchWhatsAppMedia } from '../_shared/nexa-whatsapp.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED = /^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac|amr|wav|webm))$/

Deno.serve(async (req) => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  if (!req.headers.get('Authorization')) return json({ error: 'Não autenticado' }, 401)
  const body = await req.json().catch(() => ({})) as { message_id?: unknown }
  const id = typeof body.message_id === 'string' && UUID.test(body.message_id) ? body.message_id : null
  if (!id) return json({ error: 'Mensagem inválida' }, 400)
  const { data: ref, error } = await userClient(req).rpc('nexa_message_media_ref', { p_message: id })
  if (error || !ref) return json({ error: error?.code === '42501' ? 'Sem permissão' : 'Mídia indisponível' }, error?.code === '42501' ? 403 : 404)
  const { data: access } = await serviceClient().rpc('service_nexa_media_access', { p_conversation: ref.conversation_id })
  if (!access?.ok || !access.token) return json({ error: 'WhatsApp da loja sem token configurado' }, 503)
  try {
    const media = await fetchWhatsAppMedia((u, i) => fetch(u, i), { token: access.token, mediaId: ref.media_id,
      graphVersion: Deno.env.get('NEXA_WA_GRAPH_VERSION') ?? undefined, allowed: ALLOWED })
    return new Response(media.data as BodyInit, { headers: { ...cors(req), 'Content-Type': media.mimeType, 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    console.error('nexa media', e instanceof Error ? e.message : 'erro')
    return json({ error: 'Mídia indisponível (o WhatsApp guarda por tempo limitado)' }, 502)
  }
})
