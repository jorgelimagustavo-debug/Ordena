// Integração v1: link oficial wa.me. Nenhuma mensagem é enviada automaticamente;
// o pedido já foi gravado no banco antes de abrir a conversa.
// Nada aqui registra telefone ou nome em console/log.

/** Normaliza para o formato internacional exigido pelo wa.me. Números brasileiros
 *  informados sem o código do país (DDD + número, 10 ou 11 dígitos) recebem o prefixo 55. */
export function whatsappDigits(number: string): string {
  const digits = (number ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length === 10 || digits.length === 11) return '55' + digits
  return digits
}

/** WhatsApp brasileiro válido (mesma regra do banco): 55 + DDD + fixo (8 dígitos) ou celular (9 + 8 dígitos). */
export function isValidBrWhatsapp(number: string): boolean {
  return /^55[1-9][1-9](9\d{8}|[2-8]\d{7})$/.test(whatsappDigits(number))
}

/** Telefone utilizável num link wa.me (BR válido ou internacional com 12 a 15 dígitos). */
export function isValidWhatsapp(number: string): boolean {
  const d = whatsappDigits(number)
  if (d.startsWith('55')) return isValidBrWhatsapp(d)
  return /^[1-9]\d{11,14}$/.test(d)
}

export function whatsappUrl(number: string, message: string): string {
  return `https://wa.me/${whatsappDigits(number)}?text=${encodeURIComponent(message)}`
}

/** Texto livre numa linha, sem marcadores de formatação do WhatsApp (*, _, ~, `) nem caracteres de controle. */
export function waText(text: string, max = 60): string {
  // eslint-disable-next-line no-control-regex
  return (text ?? '').replace(/[\u0000-\u001f\u007f*_~`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

export type StatusNotice = 'preparing' | 'out_for_delivery' | 'ready_pickup'

export const STATUS_NOTICES: Record<StatusNotice, string> = {
  preparing: 'Em preparo',
  out_for_delivery: 'Saiu para entrega',
  ready_pickup: 'Pronto para retirada',
}

/**
 * Mensagem pronta de status para o cliente, com a identidade da loja.
 * Primeiro nome e nome da loja são sanitizados (sem quebras de linha nem * _ ~ `) para não quebrar o negrito.
 * Sem nome da loja, a mensagem de preparo usa o texto alternativo (só "via *ORDENA*").
 */
export function statusMessage(kind: StatusNotice, customerName: string, orderNumber: number, storeName?: string | null): string {
  const name = waText(customerName).split(' ')[0] || 'cliente'
  const store = waText(storeName ?? '', 80)
  const order = `*Pedido #${Math.trunc(orderNumber)}*`
  switch (kind) {
    case 'preparing':
      return store
        ? `Olá, *${name}*! Tudo bem? Seu ${order} já entrou em preparo aqui na *${store}* (via *ORDENA*). Assim que avançar, te avisamos por aqui!`
        : `Olá, *${name}*! Tudo bem? Seu ${order} já entrou em preparo (via *ORDENA*). Assim que avançar, te avisamos por aqui!`
    case 'out_for_delivery':
      return `*${name}*, seu ${order} acabou de sair para entrega! Fique atento ao celular e à campainha/portão. Qualquer coisa, é só chamar por aqui.`
    case 'ready_pickup':
      return `Olá, *${name}*! Seu ${order} já está pronto e te aguardando para retirada no balcão. É só chegar e informar o número do pedido!`
  }
}

/** Avisos que fazem sentido para o tipo de pedido (entrega x retirada). */
export function noticesFor(fulfillment: string): StatusNotice[] {
  if (fulfillment === 'delivery') return ['preparing', 'out_for_delivery']
  if (fulfillment === 'pickup') return ['preparing', 'ready_pickup']
  return ['preparing']
}

export type WhatsappMode = 'off' | 'link' | 'cloud_api'
