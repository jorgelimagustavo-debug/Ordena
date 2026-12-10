// Regras de tela do checkout público. Só orientam o cliente: o servidor (quote_order/place_order) continua
// validando e calculando tudo.

/** Valor digitado pelo cliente ("100", "100,50", "R$ 1.000,00") em número; vazio ou inválido = null. */
export function parseMoney(text: string): number | null {
  let t = (text ?? '').replace(/[^\d.,]/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

/** Aviso do troco: valor ilegível ou menor que o total. Vazio = sem troco (sem aviso). */
export function changeIssue(text: string, total: number | null | undefined, fmt: (v: number) => string): string | null {
  if (!(text ?? '').trim()) return null
  const v = parseMoney(text)
  if (v === null) return 'Digite só o valor, ex.: 100'
  if (total != null && v < total) return `O troco precisa ser para um valor acima do total (${fmt(total)}).`
  return null
}

/** Mesma regra do servidor: DDD + número, 10 a 15 dígitos. Vazio não mostra aviso (o campo é obrigatório). */
export function phoneIssue(phone: string): string | null {
  const d = (phone ?? '').replace(/\D/g, '')
  if (!d) return null
  return d.length < 10 || d.length > 15 ? 'Confira o telefone com DDD, ex.: (11) 91234-5678' : null
}

export type TrackStep = { status: string; state: 'done' | 'current' | 'next' }

/** Etapas do acompanhamento conforme o tipo de pedido. Cancelado não tem etapas (a tela mostra o aviso). */
export function trackingSteps(fulfillment: string, status: string): TrackStep[] {
  if (status === 'cancelled') return []
  const flow = fulfillment === 'delivery'
    ? ['pending', 'confirmed', 'preparing', 'out_for_delivery', 'delivered']
    : ['pending', 'confirmed', 'preparing', 'ready', 'delivered']
  let at = flow.indexOf(status)
  // status fora do fluxo (ex.: "ready" num pedido de entrega): considera a etapa anterior mais próxima
  if (at < 0) at = status === 'ready' ? flow.indexOf('preparing') : 0
  return flow.map((s, i) => ({ status: s, state: i < at || (i === at && s === 'delivered') ? 'done' : i === at ? 'current' : 'next' }))
}
