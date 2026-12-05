// Integração v1: link oficial wa.me. Nenhuma mensagem é enviada automaticamente;
// o pedido já foi gravado no banco antes de abrir a conversa.
export function whatsappUrl(number: string, message: string): string {
  const digits = number.replace(/\D/g, '')
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}
