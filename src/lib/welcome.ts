// MENSAGEM DE BOAS-VINDAS ORDENA — gerada só com dados reais da loja.
// Seções sem dado (sem horários, sem regiões de entrega, sem retirada…) são omitidas: nada é inventado.
// Não há envio automático: o lojista copia e cola (ex.: "Mensagem de saudação" do WhatsApp Business).
import { waText } from './whatsapp'

export type Segment = 'pizzaria' | 'hamburgueria' | 'restaurante' | 'sorveteria' | 'cafeteria' | 'outro'

export const SEGMENTS: { value: Segment; label: string; emoji: string; item: string }[] = [
  { value: 'pizzaria', label: 'Pizzaria', emoji: '🍕', item: 'na sua pizza' },
  { value: 'hamburgueria', label: 'Hamburgueria', emoji: '🍔', item: 'no seu lanche' },
  { value: 'restaurante', label: 'Restaurante', emoji: '🍽️', item: 'no seu prato' },
  { value: 'sorveteria', label: 'Sorveteria', emoji: '🍦', item: 'no seu sorvete' },
  { value: 'cafeteria', label: 'Cafeteria', emoji: '☕', item: 'no seu pedido' },
  { value: 'outro', label: 'Outro', emoji: '🛍️', item: 'no seu pedido' },
]

export type OpeningHours = Record<string, [string, string][]>

export interface WelcomeSource {
  name: string
  link: string
  segment: Segment | null
  opening_hours: OpeningHours | null
  accepts_delivery: boolean
  accepts_pickup: boolean
  zones: string[]
  pickup_address: string | null
}

const DAYS: [string, string][] = [['mon', 'segunda'], ['tue', 'terça'], ['wed', 'quarta'], ['thu', 'quinta'], ['fri', 'sexta'], ['sat', 'sábado'], ['sun', 'domingo']]
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "18:00" → "18h"; "18:30" → "18h30". */
export function fmtTime(t: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '')
  if (!m) return ''
  return `${Number(m[1])}h${m[2] === '00' ? '' : m[2]}`
}

/** "a, b e c" */
export function joinPt(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`
}

function validRanges(r: unknown): [string, string][] {
  if (!Array.isArray(r)) return []
  return r.filter((x): x is [string, string] => Array.isArray(x) && fmtTime(x[0]) !== '' && fmtTime(x[1]) !== '')
}

/** Agrupa dias seguidos com o mesmo horário. Sem nenhum horário cadastrado, devolve listas vazias
 *  (a loja segue "sempre aberta" e a mensagem não afirma horários nem dias fechados). */
export function describeHours(hours: OpeningHours | null): { open: string[]; closed: string[] } {
  const per = DAYS.map(([k, label]) => ({ label, ranges: validRanges(hours?.[k]) }))
  if (per.every((d) => d.ranges.length === 0)) return { open: [], closed: [] }
  const key = (r: [string, string][]) => r.map(([a, b]) => `${fmtTime(a)} às ${fmtTime(b)}`).join(' e ')
  const open: string[] = []
  let i = 0
  while (i < per.length) {
    if (per[i].ranges.length === 0) { i++; continue }
    const k = key(per[i].ranges)
    let j = i
    while (j + 1 < per.length && per[j + 1].ranges.length > 0 && key(per[j + 1].ranges) === k) j++
    const days = j === i ? per[i].label : j === i + 1 ? `${per[i].label} e ${per[j].label}` : `${per[i].label} a ${per[j].label}`
    open.push(`${cap(days)}: ${k}`)
    i = j + 1
  }
  const closed = per.filter((d) => d.ranges.length === 0).map((d) => d.label)
  return { open, closed: closed.length ? [cap(joinPt(closed))] : [] }
}

export function buildWelcomeMessage(s: WelcomeSource): string {
  const seg = SEGMENTS.find((x) => x.value === s.segment) ?? SEGMENTS.find((x) => x.value === 'restaurante')!
  const name = waText(s.name, 120) || 'nossa loja'
  const { open, closed } = describeHours(s.opening_hours)
  const out: string[] = []
  out.push(`${seg.emoji} *OLÁ! SEJA MUITO BEM-VINDO(A)!*`, '', `*${name}* tem o prazer de receber você! ❤️`, '')
  out.push('🛍️ Faça seu pedido diretamente pelo nosso cardápio digital:', '', `🔗 ${s.link}`)
  if (open.length) out.push('', '⏰ *HORÁRIOS DE FUNCIONAMENTO*', ...open)
  if (closed.length) out.push('', '🔴 *DIAS DE FECHAMENTO*', ...closed)
  const service: string[] = []
  if (s.accepts_delivery) {
    const zones = s.zones.map((z) => waText(z, 60)).filter(Boolean)
    service.push(zones.length ? `Entregamos em: ${joinPt(zones)}.` : 'Fazemos entregas.')
  }
  if (s.accepts_pickup) {
    const addr = waText(s.pickup_address ?? '', 160)
    service.push(addr ? `Retirada no local: ${addr}.` : 'Retirada no local.')
  }
  if (service.length && open.length) service.push(`${s.accepts_delivery && s.accepts_pickup ? 'Entregas e retiradas' : s.accepts_delivery ? 'Entregas' : 'Retiradas'} durante o horário de funcionamento.`)
  if (service.length) out.push('', `🛵 *${s.accepts_delivery && s.accepts_pickup ? 'ENTREGAS E RETIRADAS' : s.accepts_delivery ? 'ENTREGAS' : 'RETIRADAS'}*`, ...service)
  out.push('', '📋 No nosso cardápio você encontra produtos, preços, adicionais e opções para personalizar seu pedido.')
  out.push('', `📝 Quer fazer alguma alteração ${seg.item}? É só adicionar uma observação durante a montagem do pedido!`)
  out.push('', '💬 Precisa de ajuda? Nossa equipe está à disposição para atender você.')
  out.push('', `❤️ *${name}* agradece sua preferência!`, '', '_Pedidos com tecnologia ORDENA._')
  return out.join('\n')
}

/** Impressão dos dados que alimentam a mensagem (FNV-1a 32 bits). Muda quando horários, link,
 *  entrega, retirada, regiões, nome ou segmento mudam. */
export function welcomeSourceHash(s: WelcomeSource): string {
  const norm = { ...s, zones: [...s.zones].sort(), opening_hours: DAYS.map(([k]) => validRanges(s.opening_hours?.[k])) }
  const str = JSON.stringify(norm, Object.keys(norm).sort())
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return 'v1:' + (h >>> 0).toString(16).padStart(8, '0')
}

export const WELCOME_MAX = 4000
