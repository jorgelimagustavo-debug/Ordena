// Código do talão de entrega (número do pedido + dígito Luhn) e link do QR.
// Mesmo cálculo do banco (private.dispatch_check_digit / parse_dispatch_code). Módulo puro.

/** Dígito verificador Luhn do número do pedido (dobra as posições ímpares a partir da direita). */
export function dispatchCheckDigit(n: number): number {
  const s = String(Math.trunc(Math.abs(n)))
  let sum = 0
  for (let i = 0; i < s.length; i++) {
    let d = Number(s[s.length - 1 - i])
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return (10 - (sum % 10)) % 10
}

/** Código impresso no talão: "1234-4". */
export function dispatchCode(n: number): string {
  return `${Math.trunc(n)}-${dispatchCheckDigit(n)}`
}

/** "1234-4", "12344", "#1234-4" ou com espaços -> 1234. Formato ou dígito errado -> null. */
export function parseDispatchCode(code: string | null | undefined): number | null {
  const v = (code ?? '').replace(/[\s#]/g, '')
  const m = /^([0-9]{1,9})-?([0-9])$/.exec(v)
  if (!m) return null
  const n = Number(m[1])
  if (n < 1 || dispatchCheckDigit(n) !== Number(m[2])) return null
  return n
}

/** Parâmetro do link do QR que abre a conferência no painel do entregador. */
export const CHECK_PARAM = 'conferir'

/** Link gravado no QR do talão: abre "Minhas entregas" já conferindo o pacote (pede login de entregador). */
export function dispatchLink(origin: string, slug: string, orderNumber: number): string {
  return `${origin.replace(/\/+$/, '')}/app/${encodeURIComponent(slug)}/minhas-entregas?${CHECK_PARAM}=${dispatchCode(orderNumber)}`
}
