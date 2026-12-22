import { describe, expect, it, vi } from 'vitest'
import { ORDER_NOT_PLACED_TEXT, ORDER_TOOL, buildSystemPrompt, claimsOrderConfirmation, runNexaAgent, sanitizeOrderArgs, sanitizeToolArgs,
  type AgentContext, type ChatAdapter, type ModelRequest, type ModelResponse } from '../../supabase/functions/_shared/nexa-ai-core'
import { nextHopDelayMs, processReplyEvent, sendOneNow, type Rpc } from '../../supabase/functions/_shared/nexa-worker'
import type { FetchLike } from '../../supabase/functions/_shared/nexa-whatsapp'
import { handoffKindLabel, inboxFilterCounts, messageSenderLabel, nexaWindowText } from './nexa'

const P1 = '11111111-1111-4111-8111-111111111111'
const A1 = '33333333-3333-4333-8333-333333333333'
const ctx = (o: Partial<AgentContext> = {}): AgentContext => ({ storeName: 'Loja X', assistantName: 'Nina', tone: 'friendly', isOpen: true,
  menuUrl: 'https://ordenaapp.com.br/lojax', catalogImagesEnabled: false, audioReplyEnabled: false, handoffEnabled: true, ...o })
function fakeChat(responses: Partial<ModelResponse>[]): ChatAdapter & { calls: ModelRequest[] } {
  const calls: ModelRequest[] = []
  let i = 0
  return { provider: 'fake', model: 'fake-1', calls, async generate(req) {
    calls.push(structuredClone(req))
    return { text: null, toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 }, ...responses[Math.min(i++, responses.length - 1)] }
  } }
}
const SUMMARY = '*Resumo do seu pedido*\n2x Pizza — R$ 90,00\n*Total: R$ 90,00*\n\nResponda *SIM* para confirmar ou *NÃO* para cancelar.'

describe('pedido: argumentos e ferramenta', () => {
  it('só ids, quantidades e textos; valores enviados pelo modelo são descartados', () => {
    const r = sanitizeOrderArgs({ items: [{ product_id: P1, quantity: 300, addon_ids: [A1, 'x'], price: 1, notes: ' sem cebola ' }],
      fulfillment: 'delivery', payment_method: 'cash', change_for: 'R$ 100,00', total: 0.01, delivery_fee: 0,
      address: { street: 'Rua A', number: '10', hack: '<script>' }, customer_name: 'Ana' })
    expect(r).toEqual({ items: [{ product_id: P1, quantity: 99, addon_ids: [A1], notes: 'sem cebola' }], fulfillment: 'delivery',
      payment_method: 'cash', customer_name: 'Ana', change_for: '100,00', address: { street: 'Rua A', number: '10' } })
    expect(JSON.stringify(r)).not.toMatch(/total|price|fee/)
  })
  it('recusa produto que não é UUID, entrega inválida e pagamento desconhecido', () => {
    expect(sanitizeOrderArgs({ items: [{ product_id: 'pizza' }], fulfillment: 'pickup', payment_method: 'pix' })).toBeNull()
    expect(sanitizeOrderArgs({ items: [], fulfillment: 'pickup', payment_method: 'pix' })).toBeNull()
    expect(sanitizeOrderArgs({ items: [{ product_id: P1 }], fulfillment: 'drone', payment_method: 'pix' })).toBeNull()
    expect(sanitizeOrderArgs({ items: [{ product_id: P1 }], fulfillment: 'pickup', payment_method: 'boleto' })).toBeNull()
    expect(sanitizeToolArgs('prepare_order', { items: [{ product_id: P1 }], fulfillment: 'pickup', payment_method: 'pix' }))
      .toEqual({ items: [{ product_id: P1, quantity: 1, addon_ids: [] }], fulfillment: 'pickup', payment_method: 'pix' })
  })
  it('a ferramenta só é oferecida com a opção da loja ligada; o prompt diz que só o cliente confirma', async () => {
    const off = fakeChat([{ text: 'Peça pelo cardápio.' }])
    await runNexaAgent({ chat: off, tools: async () => ({}), context: ctx(), history: [], pending: [{ type: 'text', text: 'quero pedir' }] })
    expect(off.calls[0].tools.map((t) => t.name)).not.toContain('prepare_order')
    const on = fakeChat([{ text: 'O que vai querer?' }])
    await runNexaAgent({ chat: on, tools: async () => ({}), context: ctx({ orderTakingEnabled: true }), history: [], pending: [{ type: 'text', text: 'quero pedir' }] })
    expect(on.calls[0].tools.map((t) => t.name)).toContain(ORDER_TOOL.name)
    expect(buildSystemPrompt(ctx({ orderTakingEnabled: true }))).toMatch(/quem confirma é o cliente, respondendo SIM/)
  })
})

describe('pedido: resumo do banco e bloqueio de confirmação pela IA', () => {
  it('rascunho preparado: envia o resumo do banco sem passar pelo modelo', async () => {
    const tools = vi.fn(async () => ({ draft_id: 'd1', summary: SUMMARY, total: 90 }))
    const chat = fakeChat([{ toolCalls: [{ name: 'prepare_order', args: { items: [{ product_id: P1, quantity: 2 }], fulfillment: 'pickup', payment_method: 'pix', total: 1 } }] },
                           { text: 'Pedido confirmado! Total R$ 1,00' }])
    const r = await runNexaAgent({ chat, tools, context: ctx({ orderTakingEnabled: true }), history: [], pending: [{ type: 'text', text: '2 pizzas' }] })
    expect(r).toMatchObject({ outcome: 'order_draft', reply: { text: SUMMARY } })
    expect(chat.calls).toHaveLength(1) // o modelo não escreve nada depois do resumo
    expect(tools).toHaveBeenCalledWith('prepare_order', { items: [{ product_id: P1, quantity: 2, addon_ids: [] }], fulfillment: 'pickup', payment_method: 'pix' })
  })
  it('erro do banco volta para o modelo explicar (sem rascunho)', async () => {
    const chat = fakeChat([{ toolCalls: [{ name: 'prepare_order', args: { items: [{ product_id: P1 }], fulfillment: 'delivery', payment_method: 'pix' } }] },
                           { text: 'Qual o endereço de entrega?' }])
    const r = await runNexaAgent({ chat, tools: async () => ({ error: 'Pergunte o endereço de entrega (rua e número).' }),
      context: ctx({ orderTakingEnabled: true }), history: [], pending: [{ type: 'text', text: 'entrega' }] })
    expect(r).toMatchObject({ outcome: 'answered', reply: { text: 'Qual o endereço de entrega?' } })
  })
  it('a IA nunca diz que o pedido foi feito/confirmado', async () => {
    expect(claimsOrderConfirmation('Seu pedido foi confirmado!')).toBe(true)
    expect(claimsOrderConfirmation('Pronto, registrei seu pedido')).toBe(true)
    expect(claimsOrderConfirmation('Para confirmar o pedido, responda SIM ao resumo')).toBe(false)
    const r = await runNexaAgent({ chat: fakeChat([{ text: 'Pedido anotado, já vai sair!' }]), tools: async () => ({}), context: ctx({ orderTakingEnabled: true }),
      history: [], pending: [{ type: 'text', text: 'manda 1 pizza' }] })
    expect(r).toMatchObject({ outcome: 'blocked', reply: { text: ORDER_NOT_PLACED_TEXT } })
  })
  it('status real de pedido (get_order_status) pode dizer "confirmado"', async () => {
    const chat = fakeChat([{ toolCalls: [{ name: 'get_order_status', args: {} }] }, { text: 'Seu pedido nº 12 foi confirmado pela loja e está em preparo.' }])
    const r = await runNexaAgent({ chat, tools: async () => ({ orders: [{ number: 12, status: 'confirmed' }] }), context: ctx(), history: [],
      pending: [{ type: 'text', text: 'e meu pedido?' }] })
    expect(r.outcome).toBe('answered')
  })
})

describe('worker: confirmação, envio imediato e reagendamento', () => {
  function db(over: Record<string, unknown>) {
    const calls: string[] = []
    const rpc: Rpc = async (fn) => { calls.push(fn); return fn in over ? over[fn] : null }
    return { rpc, calls }
  }
  it('SIM/NÃO decidido no banco: não chama a IA nem consome franquia', async () => {
    const d = db({ service_nexa_order_confirmation: { action: 'confirmed', message_id: 'o1' } })
    const chat = fakeChat([{ text: 'x' }])
    expect(await processReplyEvent({ rpc: d.rpc, fetch: async () => new Response(''), chat }, { message_id: 'm1' })).toEqual({ result: 'order:confirmed', sendQueued: 1 })
    expect(d.calls).toEqual(['service_nexa_order_confirmation'])
    expect(chat.calls).toHaveLength(0)
  })
  it('envio imediato da Central reserva pela chave e não envia duas vezes', async () => {
    const out = { action: 'send', to: '5511999990000', phone_number_id: '123', type: 'text', body: 'Oi', token: 'T' }
    const sent = vi.fn<FetchLike>(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT' }] })))
    const ok = db({ service_nexa_claim_event_by_key: [{ id: 7, payload: {} }], service_nexa_outbound: out })
    expect(await sendOneNow({ rpc: ok.rpc, fetch: sent, supabaseUrl: '' }, 'w', 'm1')).toBe('sent')
    expect(ok.calls).toEqual(['service_nexa_claim_event_by_key', 'service_nexa_outbound', 'service_nexa_mark_sent', 'service_nexa_finish_event'])
    const busy = db({ service_nexa_claim_event_by_key: [] })
    expect(await sendOneNow({ rpc: busy.rpc, fetch: sent, supabaseUrl: '' }, 'w', 'm1')).toBe('skip:not_pending')
    expect(sent).toHaveBeenCalledTimes(1)
    const fail = db({ service_nexa_claim_event_by_key: [{ id: 8, payload: {} }], service_nexa_outbound: out })
    expect(await sendOneNow({ rpc: fail.rpc, fetch: async () => new Response('{}', { status: 503 }), supabaseUrl: '' }, 'w', 'm2')).toMatch(/^retry:/)
    expect(fail.calls.at(-1)).toBe('service_nexa_finish_event')
  })
  it('reagenda só retentativas próximas e com limite de saltos', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    expect(nextHopDelayMs({ due: 1, next_at: '2026-12-22T12:00:30Z' }, now, 0)).toBe(31000)
    expect(nextHopDelayMs({ due: 1, next_at: '2026-12-22T11:59:00Z' }, now, 0)).toBe(1000)
    expect(nextHopDelayMs({ due: 1, next_at: '2026-12-22T12:05:00Z' }, now, 0)).toBeNull()
    expect(nextHopDelayMs({ due: 1, next_at: '2026-12-22T12:00:10Z' }, now, 3)).toBeNull()
    expect(nextHopDelayMs({ due: 0, next_at: null }, now, 0)).toBeNull()
    expect(nextHopDelayMs(null, now, 0)).toBeNull()
  })
})

describe('Central: textos da tela', () => {
  it('tipo do transbordo, remetente, janela e contadores', () => {
    expect(handoffKindLabel('payment_proof')).toBe('Comprovante de pagamento')
    expect(handoffKindLabel('desconhecido')).toBe('Atendimento')
    expect(messageSenderLabel({ direction: 'in', sender_type: 'customer' }, 'Ana')).toBe('Ana')
    expect(messageSenderLabel({ direction: 'out', sender_type: 'ai' }, 'Ana')).toBe('Atendente virtual')
    expect(messageSenderLabel({ direction: 'out', sender_type: 'human', sender_name: 'Bia' }, 'Ana')).toBe('Bia (equipe)')
    expect(messageSenderLabel({ direction: 'out', sender_type: 'system' }, null)).toBe('Sistema')
    expect(nexaWindowText(true)).toMatch(/responder/)
    expect(nexaWindowText(false)).toMatch(/24 horas/)
    expect(inboxFilterCounts({ ai: 2, human: 1, closed: 4, handoffs: 1, payment_proofs: 1 })).toEqual({ all: 3, ai: 2, human: 1, handoffs: 1, closed: 4 })
  })
})

import { HIGHLIGHT_STAGE_LABEL, highlightDismissKey, highlightView } from './nexa'
describe('Destaque Estratégico do NEXA', () => {
  it('desligado, nulo ou loja com NEXA: nada aparece', () => {
    expect(highlightView(null)).toBeNull()
    expect(highlightView({ sidebar: false, dashboard: false, state: 'active' })).toBeNull()
  })
  it('selo e convite nunca prometem contratação com as vendas fechadas', () => {
    const v = highlightView({ sidebar: true, dashboard: false, stage: 'development', accepting_new: false })!
    expect(v).toMatchObject({ sidebar: true, dashboard: false, badge: 'EM DESENVOLVIMENTO', cta: 'Conhecer o NEXA' })
    expect(v.note).toMatch(/sem contratação/)
    expect(highlightView({ sidebar: false, dashboard: true, stage: 'coming_soon', accepting_new: true })).toMatchObject({ badge: HIGHLIGHT_STAGE_LABEL.coming_soon, cta: 'Conhecer e contratar' })
    expect(highlightView({ sidebar: true, dashboard: true, stage: 'x' as never })!.badge).toBe('EM DESENVOLVIMENTO')
  })
  it('dispensar vale por loja e por selo', () => {
    expect(highlightDismissKey('t1', 'development')).not.toBe(highlightDismissKey('t1', 'coming_soon'))
    expect(highlightDismissKey('t1', 'development')).not.toBe(highlightDismissKey('t2', 'development'))
  })
})
