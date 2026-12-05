// Integração v1: link oficial wa.me. Nenhuma mensagem é enviada automaticamente;
// o pedido já foi gravado no banco antes de abrir a conversa.

/** Normaliza para o formato internacional exigido pelo wa.me. Números brasileiros
 *  informados sem o código do país (DDD + número, 10 ou 11 dígitos) recebem o prefixo 55. */
export function whatsappDigits(number: string): string {
  const digits = number.replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length === 10 || digits.length === 11) return '55' + digits
  return digits
}

export function whatsappUrl(number: string, message: string): string {
  return `https://wa.me/${whatsappDigits(number)}?text=${encodeURIComponent(message)}`
}
