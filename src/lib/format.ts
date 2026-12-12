const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const money = (v: number | string | null | undefined) => brl.format(Number(v ?? 0))
export const dateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'
export const date = (v?: string | null) => (v ? new Date(v).toLocaleDateString('pt-BR') : '—')
export const isoDate = (d: Date) => d.toISOString().slice(0, 10)

export function slugify(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

export function phoneMask(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

export const ORDER_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Aguardando confirmação', tone: 'amber' },
  confirmed: { label: 'Confirmado', tone: 'blue' },
  preparing: { label: 'Em preparo', tone: 'violet' },
  ready: { label: 'Pronto', tone: 'teal' },
  out_for_delivery: { label: 'Saiu para entrega', tone: 'sky' },
  delivered: { label: 'Concluído', tone: 'green' },
  cancelled: { label: 'Cancelado', tone: 'red' },
}

export const SUB_STATUS: Record<string, { label: string; tone: string }> = {
  incomplete: { label: 'Aguardando pagamento', tone: 'amber' },
  trialing: { label: 'Período de teste', tone: 'blue' },
  active: { label: 'Ativa', tone: 'green' },
  past_due: { label: 'Pagamento em atraso', tone: 'amber' },
  suspended: { label: 'Suspensa', tone: 'red' },
  cancelled: { label: 'Cancelada', tone: 'stone' },
  expired: { label: 'Expirada', tone: 'red' },
}

export const PAYMENT_METHODS: Record<string, string> = {
  pix: 'Pix', cash: 'Dinheiro', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito',
  meal_voucher: 'Vale-refeição',
}
/** Nome para exibir (inclui 'tab': rodada de mesa ainda sem pagamento; a forma real entra no fechamento da conta).
 *  Listas de escolha continuam usando PAYMENT_METHODS, que não tem 'tab'. */
export const paymentLabel = (k: string | null | undefined) => (k === 'tab' ? 'Na conta da mesa' : k ? PAYMENT_METHODS[k] ?? k : '—')

/** Situação da entrega (tabela deliveries), sempre em português para a loja e o entregador. */
export const DELIVERY_STATUS: Record<string, { label: string; tone: string }> = {
  assigned: { label: 'Atribuída', tone: 'amber' },
  picked_up: { label: 'Em rota', tone: 'sky' },
  delivered: { label: 'Entregue', tone: 'green' },
  failed: { label: 'Não entregue', tone: 'red' },
  cancelled: { label: 'Cancelada', tone: 'stone' },
}

export const FULFILLMENT: Record<string, string> = { delivery: 'Entrega', pickup: 'Retirada', dine_in: 'No local' }
