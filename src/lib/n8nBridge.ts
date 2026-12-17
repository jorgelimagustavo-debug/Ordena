// Sinal da ponte n8n no app. NÃO há URL nem segredo do n8n aqui: o app só avisa a Edge Function `n8n-bridge`
// (no próprio Supabase) que algo aconteceu, com uma referência (token do pedido, id do pedido ou id do vínculo).
// O servidor confere, monta o evento com a lista fechada de campos, assina e envia (supabase/functions/n8n-bridge).
//
// Desligado por padrão, em duas camadas:
//   1) no app: sem VITE_N8N_BRIDGE=on (chave booleana, não é segredo) nada acontece e o código de envio nem entra
//      no bundle; também nunca avisa em loja de teste, no Storybook, em testes ou com navegador automatizado;
//   2) no servidor: sem N8N_WEBHOOK_URL/N8N_WEBHOOK_SECRET a função responde 204 sem ler o banco.
// Fire-and-forget: nunca lança erro, não é aguardado por quem chama e não atrasa pedido, status ou convite.

export type BridgeSignal =
  | { type: 'order.created'; token: string }
  | { type: 'order.status_changed'; order_id: string }
  | { type: 'staff.access_created'; member_id: string }

type TenantLike = { is_test?: boolean | null; slug?: string | null } | null | undefined

// leitura estática: o Vite troca pelo valor no build e, desligado, o resto vira código morto
const FLAG = import.meta.env.VITE_N8N_BRIDGE === 'on'

/** Regra pura (testada): só avisa com a chave ligada, fora de testes/Storybook/automação e fora de lojas de teste. */
export function bridgeAllowed(o: { flag: boolean; tenant: TenantLike; mode?: string; storybook?: unknown; webdriver?: boolean }): boolean {
  if (!o.flag || o.mode === 'test' || o.storybook || o.webdriver) return false
  if (!o.tenant || o.tenant.is_test || /^(qa|teste)-/.test(o.tenant.slug ?? '')) return false
  return true
}

export function signalBridge(signal: BridgeSignal, tenant: TenantLike): void {
  if (!FLAG) return
  const ok = bridgeAllowed({ flag: FLAG, tenant, mode: import.meta.env.MODE, storybook: import.meta.env.STORYBOOK,
    webdriver: typeof navigator !== 'undefined' && navigator.webdriver === true })
  if (!ok) return
  void import('./n8nBridgeSend').then((m) => m.sendSignal(signal)).catch(() => {})
}
