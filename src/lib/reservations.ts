// Regras puras das Reservas de Mesa (ORDENA Comandas 1.5). Horários livres, conflito, fuso da loja
// e permissões são decididos pelo servidor (reservation_slots / save_reservation / seat_reservation).
import { waText, whatsappUrl } from './whatsapp'

export interface SlotTable { id: string; label: string; capacity: number | null; sector_name: string | null }
export interface ReservationSlot { time: string; starts_at: string; ends_at: string; tables: SlotTable[] }
export type SlotsReason = 'out_of_range' | 'closed' | 'full' | 'error' | null
export interface SlotsResult { date: string; guests: number; timezone: string; today: string; max_date: string; duration_min: number
  slots: ReservationSlot[]; reason: SlotsReason }

export type ReservationStatus = 'booked' | 'seated' | 'no_show' | 'cancelled'
export interface Reservation { id: string; status: ReservationStatus; time: string; end_time: string; date: string; starts_at: string; ends_at: string
  table_id: string; table_label: string; table_capacity: number | null; guests: number; customer_name: string
  customer_phone: string | null; customer_email: string | null; customer_linked: boolean; notes: string | null; session_id: string | null
  table_busy: boolean; late: boolean; can_seat: boolean }
export interface ReservationSettings { duration_min: number; slot_min: number; max_days_ahead: number }
export interface ReservationDay { date: string; today: string; timezone: string; max_date: string; settings: ReservationSettings
  can_contact: boolean; can_create: boolean; can_manage: boolean; reservations: Reservation[] }

export const RESERVATION_STATUS: Record<ReservationStatus, { label: string; tone: string }> = {
  booked: { label: 'Confirmada', tone: 'blue' },
  seated: { label: 'Sentou', tone: 'green' },
  no_show: { label: 'Não veio', tone: 'red' },
  cancelled: { label: 'Cancelada', tone: 'stone' },
}

export const NO_SLOTS_MESSAGE = 'Nenhum horário livre neste dia. Tente outro dia ou menos pessoas.'

/** Mensagem quando o dia não tem horário livre. */
export function slotsMessage(reason: SlotsReason, maxDate?: string): string {
  if (reason === 'closed') return 'A loja não abre neste dia. Escolha outro dia.'
  if (reason === 'error') return 'Não foi possível buscar os horários. Verifique a conexão e tente de novo.'
  if (reason === 'out_of_range') return maxDate ? `Escolha um dia entre hoje e ${shortDate(maxDate)}.` : 'Escolha um dia a partir de hoje.'
  return NO_SLOTS_MESSAGE
}

const isoParts = (iso: string) => iso.slice(0, 10).split('-').map(Number) as [number, number, number]
/** "21/12" a partir de "2026-12-21" (sem converter fuso: a data já é a da loja). */
export function shortDate(iso: string): string {
  const [, m, d] = isoParts(iso)
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
/** "Hoje", "Amanhã" ou "sexta, 25/12". */
export function dayLabel(iso: string, today: string): string {
  if (iso === today) return 'Hoje'
  if (iso === addDays(today, 1)) return 'Amanhã'
  const [y, m, d] = isoParts(iso)
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${shortDate(iso)}`
}
/** Soma dias a uma data AAAA-MM-DD (aritmética de calendário, sem fuso). */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = isoParts(iso)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** E-mail opcional: vazio vale; se informado, precisa ter formato de e-mail. */
export function emailIssue(v: string): string | null {
  const s = v.trim()
  if (!s) return null
  return s.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? null : 'Confira o e-mail'
}

/** Pessoas digitadas: 1 a 99. */
export function guestsIssue(v: string): string | null {
  if (!/^\d+$/.test(v.trim())) return 'Informe quantas pessoas'
  const n = Number(v)
  return n >= 1 && n <= 99 ? null : 'De 1 a 99 pessoas'
}

export interface ReservationForm { name: string; email: string; phone: string; guests: string; date: string; time: string; table: string; notes: string }

/** Problemas que impedem enviar; o servidor revalida tudo (inclusive se o horário ainda está livre). */
export function reservationIssues(f: ReservationForm, phoneIssue: (v: string) => string | null): Partial<Record<keyof ReservationForm, string>> {
  const out: Partial<Record<keyof ReservationForm, string>> = {}
  if (!f.name.trim()) out.name = 'Informe o nome do cliente'
  else if (f.name.trim().length > 120) out.name = 'Use até 120 caracteres'
  const e = emailIssue(f.email); if (e) out.email = e
  const p = phoneIssue(f.phone); if (p) out.phone = p
  const g = guestsIssue(f.guests); if (g) out.guests = g
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) out.date = 'Escolha o dia'
  if (!f.time) out.time = 'Escolha um horário livre'
  if (f.notes.length > 500) out.notes = 'Use até 500 caracteres'
  return out
}

/** Mesas livres no horário escolhido (a primeira é a que a escolha automática usaria). */
export const tablesAt = (slots: ReservationSlot[], time: string): SlotTable[] => slots.find((s) => s.time === time)?.tables ?? []

/** Depois de recarregar os horários: mantém horário e mesa só se continuarem livres. */
export function keepChoice(slots: ReservationSlot[], time: string, table: string): { time: string; table: string } {
  if (!time || !slots.some((s) => s.time === time)) return { time: '', table: '' }
  return { time, table: table && tablesAt(slots, time).some((t) => t.id === table) ? table : '' }
}

/** "Mesa 2 · 4 lugares · Varanda". */
export function tableOptionLabel(t: SlotTable): string {
  return [t.label, t.capacity ? `${t.capacity} lugares` : null, t.sector_name].filter(Boolean).join(' · ')
}

/** Resumo do dia: confirmadas, pessoas esperadas, sentaram, não vieram e canceladas. */
export function dayCounts(list: Reservation[]) {
  return list.reduce((a, r) => ({ ...a, [r.status]: a[r.status] + 1, guests: a.guests + (r.status === 'booked' ? r.guests : 0) }),
    { booked: 0, seated: 0, no_show: 0, cancelled: 0, guests: 0 })
}

/** Próxima reserva confirmada de cada mesa nas próximas `windowMin` horas (para o aviso no quadro). */
export function upcomingByTable(list: Reservation[], now: number, windowMin = 120): Map<string, Reservation> {
  const out = new Map<string, Reservation>()
  for (const r of [...list].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    if (r.status !== 'booked' || out.has(r.table_id)) continue
    const start = new Date(r.starts_at).getTime()
    const end = new Date(r.ends_at).getTime()
    if (end > now && start - now <= windowMin * 60000) out.set(r.table_id, r)
  }
  return out
}

/** Mensagem opcional para a equipe mandar pelo WhatsApp (link wa.me; nada é enviado sozinho). */
export function reservationMessage(r: Pick<Reservation, 'customer_name' | 'guests' | 'time' | 'date' | 'table_label'>, storeName: string, today: string): string {
  const first = waText(r.customer_name, 60).split(' ')[0] || 'tudo bem'
  const day = dayLabel(r.date, today)
  const when = day === 'Hoje' ? 'hoje' : day === 'Amanhã' ? 'amanhã' : day
  return `Olá, ${first}! Sua reserva no ${waText(storeName, 60)} está confirmada para ${when}, às ${r.time}, para ${r.guests} ${r.guests > 1 ? 'pessoas' : 'pessoa'} (${waText(r.table_label, 40)}). Até lá!`
}
export const reservationWhatsappUrl = (r: Reservation, storeName: string, today: string) =>
  r.customer_phone ? whatsappUrl(r.customer_phone, reservationMessage(r, storeName, today)) : null
