// Comanda de pedido para impressão pelo navegador (bobina térmica 80 mm / 58 mm ou A4).
// Módulo puro: monta o HTML a partir do pedido já gravado; nada aqui acessa rede, banco ou DOM.
// Todo texto vindo do pedido é escapado (nome, endereço, observações são digitados pelo cliente).
import { dispatchCode } from './dispatchCode'
import { qrSvg } from './qr'

export type Paper = '80mm' | '58mm' | 'a4'
export const PAPERS: { value: Paper; label: string }[] = [
  { value: '80mm', label: 'Bobina térmica 80 mm (padrão)' },
  { value: '58mm', label: 'Bobina térmica 58 mm' },
  { value: 'a4', label: 'Folha A4' },
]

export interface PrintSettings { auto_print_on_confirm: boolean; paper: Paper; copies: number }
/** Loja sem registro em tenant_print_settings usa este padrão. */
export const DEFAULT_PRINT: PrintSettings = { auto_print_on_confirm: true, paper: '80mm', copies: 1 }

export interface TicketItem { name: string; quantity: number; total: number | string; notes: string | null
  addons: { id?: string; name: string; price?: number | string }[] | null }
export interface TicketOrder { number: number; created_at: string; fulfillment: string; source?: string | null
  customer_name: string; customer_phone?: string | null; address: Record<string, string | null | undefined> | null
  subtotal: number | string; discount: number | string; delivery_fee: number | string; total: number | string; coupon_code?: string | null
  payment_method: string; payment_status?: string | null; change_for: number | string | null; notes: string | null
  order_items: TicketItem[] }
export interface TicketOptions { storeName: string; paper: Paper; copies?: number; reprint?: boolean; printedAt?: Date
  /** id do adicional -> nome do grupo (ex.: "Tamanho"), quando conhecido */
  addonGroups?: Record<string, string>; timeZone?: string
  /** link do QR da saída em lote; impresso só em talão de entrega */
  dispatchLink?: string }

export const PAYMENT: Record<string, string> = { pix: 'Pix', cash: 'Dinheiro', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito', meal_voucher: 'Vale-refeição', tab: 'Na conta da mesa' }

const num = (v: number | string | null | undefined) => Number(v ?? 0)
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const fmtMoney = (v: number | string | null | undefined) => brl.format(num(v)).replace(/\u00a0/g, ' ')

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

/** Modalidade em destaque na comanda. Pedido lançado no painel para retirada = balcão. */
export function fulfillmentLabel(fulfillment: string, source?: string | null): string {
  if (fulfillment === 'delivery') return 'ENTREGA'
  if (fulfillment === 'dine_in') return 'BALCÃO / MESA'
  if (fulfillment === 'pickup') return source === 'manual' ? 'BALCÃO / RETIRADA' : 'RETIRADA'
  return fulfillment.toUpperCase()
}

/** Adicionais agrupados por grupo conhecido ("Tamanho: Grande"); os sem grupo saem como "+ Bacon, Ovo". */
export function addonLines(addons: TicketItem['addons'], groups: Record<string, string> = {}): string[] {
  const byGroup = new Map<string, string[]>()
  const loose: string[] = []
  for (const a of addons ?? []) {
    const g = a.id ? groups[a.id] : undefined
    if (g) byGroup.set(g, [...(byGroup.get(g) ?? []), a.name]); else loose.push(a.name)
  }
  return [...[...byGroup].map(([g, names]) => `${g}: ${names.join(', ')}`), ...(loose.length ? [`+ ${loose.join(', ')}`] : [])]
}

/** Troco a levar: só para dinheiro com "troco para" maior que o total. */
export function changeDue(paymentMethod: string, total: number | string, changeFor: number | string | null): number | null {
  if (paymentMethod !== 'cash' || changeFor == null) return null
  const d = Math.round((num(changeFor) - num(total)) * 100) / 100
  return d > 0 ? d : null
}

/** Dispara a impressão automática só na confirmação (pendente -> confirmado) e com a opção ligada. */
export function shouldAutoPrint(settings: Pick<PrintSettings, 'auto_print_on_confirm'>, from: string, to: string): boolean {
  return settings.auto_print_on_confirm && from === 'pending' && to === 'confirmed'
}

export function fmtPhone(phone: string | null | undefined): string {
  let d = (phone ?? '').replace(/\D/g, '')
  if (d.length === 12 || d.length === 13) d = d.startsWith('55') ? d.slice(2) : d
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return d ? `+${d}` : ''
}

/** Link de ligação: número brasileiro sem DDI ganha +55; com DDI, só o "+". Vazio se não houver número. */
export function telHref(phone: string | null | undefined): string {
  const d = (phone ?? '').replace(/\D/g, '')
  if (!d) return ''
  return `tel:+${d.length === 10 || d.length === 11 ? '55' + d : d}`
}

export function fmtDateTime(iso: string, timeZone?: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone })
}

const CSS: Record<Paper, string> = {
  '80mm': '@page{size:80mm auto;margin:0}body{width:72mm;padding:3mm 4mm;font-size:12px}',
  '58mm': '@page{size:58mm auto;margin:0}body{width:50mm;padding:2mm 4mm;font-size:11px}',
  a4: '@page{size:A4;margin:14mm}body{width:auto;max-width:150mm;margin:0 auto;font-size:14px}',
}
export const paperCss = (p: Paper) => CSS[p] ?? CSS['80mm']

export const BASE_CSS = '*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#000}' +
  'body{font-family:ui-monospace,"DejaVu Sans Mono",Menlo,Consolas,monospace;line-height:1.35;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
  '.c{text-align:center}.b{font-weight:700}.xl{font-size:1.6em;font-weight:800;letter-spacing:.02em}.l{font-size:1.15em}' +
  '.hr{border-top:1px dashed #000;margin:2mm 0}.row{display:flex;justify-content:space-between;gap:2mm}.row>span:last-child{white-space:nowrap}' +
  '.mode{border:2px solid #000;padding:1mm 0;margin:1.5mm 0;font-weight:800;font-size:1.25em;text-align:center}' +
  '.it{margin:1.2mm 0}.sub{padding-left:3mm}.obs{border:1px solid #000;padding:1mm 1.5mm;margin:1mm 0;font-weight:700}' +
  '.disp{display:flex;gap:3mm;align-items:center}.disp .qr{flex:none}.disp .qr svg{width:100%;height:100%;display:block}' +
  '.n{white-space:nowrap}.copy{break-after:page;page-break-after:always}.copy:last-child{break-after:auto;page-break-after:auto}p{margin:0}'

/** Bloco do talão de entrega: código grande + QR. O SVG só leva o link montado pelo sistema; nada digitado pelo cliente. */
export function dispatchBlockHtml(orderNumber: number, link: string, paper: Paper): string {
  const size = paper === '58mm' ? '22mm' : paper === 'a4' ? '30mm' : '26mm'
  const code = dispatchCode(orderNumber)
  return `<div class="hr"></div><div class="disp"><div class="qr" style="width:${size};height:${size}">${qrSvg(link, { title: `Código ${code}` })}</div>` +
    `<div><p class="b">CÓDIGO DA SAÍDA</p><p class="xl">${escapeHtml(code)}</p><p>Entregador: leia o QR ou digite o código para conferir o pacote.</p></div></div>`
}

/** HTML completo da comanda (documento próprio, impresso num iframe oculto). */
export function ticketHtml(o: TicketOrder, opt: TicketOptions): string {
  const e = escapeHtml
  const copies = Math.min(3, Math.max(1, Math.trunc(opt.copies ?? 1)))
  const a = o.address ?? {}
  const addr = o.fulfillment === 'delivery'
    ? [[a.street, a.number].filter(Boolean).join(', '), a.complement, a.neighborhood].filter((x) => x && String(x).trim()).join(' - ')
    : ''
  const due = changeDue(o.payment_method, o.total, o.change_for)
  const pay = PAYMENT[o.payment_method] ?? o.payment_method
  const items = o.order_items.map((i) => `<div class="it"><div class="row b"><span>${e(i.quantity)}x ${e(i.name)}</span><span>${e(fmtMoney(i.total))}</span></div>` +
    addonLines(i.addons, opt.addonGroups).map((l) => `<p class="sub">${e(l)}</p>`).join('') +
    (i.notes?.trim() ? `<p class="sub b">Obs: ${e(i.notes.trim())}</p>` : '') + '</div>').join('')
  const one = [
    `<div class="copy">`,
    `<p class="c b l">${e(opt.storeName)}</p>`,
    opt.reprint ? '<p class="c b">*** REIMPRESSÃO ***</p>' : '',
    `<p class="c xl">PEDIDO #${e(o.number)}</p>`,
    `<p class="c">${e(fmtDateTime(o.created_at, opt.timeZone))}</p>`,
    `<div class="mode">${e(fulfillmentLabel(o.fulfillment, o.source))}</div>`,
    `<p class="b">Cliente: ${e(o.customer_name)}</p>`,
    o.customer_phone ? `<p>Tel: ${e(fmtPhone(o.customer_phone))}</p>` : '',
    addr ? `<p class="b">Endereço: ${e(addr)}</p>` : '',
    o.fulfillment === 'delivery' && a.reference?.trim() ? `<p>Ref.: ${e(a.reference.trim())}</p>` : '',
    '<div class="hr"></div>', `<p class="b">ITENS</p>`, items,
    o.notes?.trim() ? `<div class="obs">OBS. DO PEDIDO: ${e(o.notes.trim())}</div>` : '',
    '<div class="hr"></div>',
    `<div class="row"><span>Subtotal</span><span>${e(fmtMoney(o.subtotal))}</span></div>`,
    num(o.discount) > 0 ? `<div class="row"><span>Desconto${o.coupon_code ? ` (${e(o.coupon_code)})` : ''}</span><span>- ${e(fmtMoney(o.discount))}</span></div>` : '',
    o.fulfillment === 'delivery' ? `<div class="row"><span>Taxa de entrega</span><span>${e(fmtMoney(o.delivery_fee))}</span></div>` : '',
    `<div class="row b l"><span>TOTAL</span><span>${e(fmtMoney(o.total))}</span></div>`,
    '<div class="hr"></div>',
    `<p class="b">Pagamento: ${e(pay)}${o.payment_status === 'paid' ? ' (PAGO)' : ' (a receber)'}</p>`,
    o.payment_method === 'cash' && o.change_for != null ? `<p>Troco para <span class="n">${e(fmtMoney(o.change_for))}</span>${due != null ? ` - levar <span class="n">${e(fmtMoney(due))}</span>` : ''}</p>` : '',
    o.fulfillment === 'delivery' && opt.dispatchLink ? dispatchBlockHtml(o.number, opt.dispatchLink, opt.paper) : '',
    '<div class="hr"></div>',
    `<p class="c">Impresso em ${e(fmtDateTime((opt.printedAt ?? new Date()).toISOString(), opt.timeZone))} - ORDENA</p>`,
    '</div>',
  ].join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Pedido #${e(o.number)}</title>` +
    `<style>${BASE_CSS}${paperCss(opt.paper)}</style></head><body>${Array.from({ length: copies }, () => one).join('')}</body></html>`
}

/** Página de teste da impressora: mostra a largura útil sem inventar pedido. */
export function testPageHtml(storeName: string, paper: Paper): string {
  const label = PAPERS.find((p) => p.value === paper)?.label ?? paper
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Teste de impressão</title><style>${BASE_CSS}${paperCss(paper)}</style></head><body>` +
    `<p class="c b l">${escapeHtml(storeName)}</p><p class="c xl">TESTE DE IMPRESSÃO</p><div class="mode">${escapeHtml(label)}</div>` +
    `<div class="hr"></div><p>Se esta linha tracejada e o quadro acima couberem inteiros no papel, a comanda sairá no tamanho certo.</p>` +
    `<div class="hr"></div><div class="row b"><span>ESQUERDA</span><span>DIREITA</span></div><div class="hr"></div><p class="c">ORDENA</p></body></html>`
}

/** Pedidos já impressos neste aparelho (para "Reimprimir"); guarda só ids, no máximo os 300 mais recentes. */
export function addPrinted(list: string[], id: string, max = 300): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max)
}
