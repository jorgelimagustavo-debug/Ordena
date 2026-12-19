// Reservas de Mesa (ORDENA Comandas 1.5): agenda do dia, "Nova reserva", Sentar (vira comanda),
// "não veio", cancelar e configuração. Horários e mesas livres vêm do servidor, no fuso da loja.
import { useEffect, useState } from 'react'
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, MessageCircle, Settings2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { phoneIssue } from '@/lib/tables'
import { addDays, dayCounts, dayLabel, keepChoice, RESERVATION_STATUS, reservationIssues, reservationWhatsappUrl, shortDate, slotsMessage,
  tableOptionLabel, tablesAt, type Reservation, type ReservationDay, type ReservationForm, type SlotsResult } from '@/lib/reservations'
import { Alert, Badge, Button, cn, confirmAction, Empty, Field, Input, Modal, Select, SkeletonList, Stat, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'

export interface FreeTable { id: string; label: string; busy: boolean }

export function ReservationsView({ tick, now, canLaunch, tables, onSeated }:
  { tick: number; now: number; canLaunch: boolean; tables: FreeTable[]; onSeated: (sessionId: string) => void }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const run = useAction()
  const [date, setDate] = useState('')
  const day = useData<ReservationDay>(() => supabase.rpc('reservations_day', { p_tenant: tid, p_date: date || null }), [tid, date, tick])
  const d = day.data
  const [editing, setEditing] = useState<Reservation | 'new' | null>(null)
  const [seating, setSeating] = useState<Reservation | null>(null)
  const [settings, setSettings] = useState(false)
  const shown = d && (!date || d.date === date) ? d : null
  const list = shown?.reservations ?? []
  const counts = dayCounts(list)
  const today = d?.today ?? ''
  const current = shown?.date ?? date

  async function setStatus(r: Reservation, status: 'cancelled' | 'no_show' | 'booked') {
    if (status === 'cancelled' && !(await confirmAction({ title: `Cancelar a reserva de ${r.customer_name}?`,
      message: `${r.time} · ${r.guests} ${r.guests > 1 ? 'pessoas' : 'pessoa'} · ${r.table_label}. A mesa fica livre neste horário.`, confirmLabel: 'Cancelar reserva', tone: 'danger' }))) return
    const msg = status === 'cancelled' ? 'Reserva cancelada' : status === 'no_show' ? `${r.customer_name}: não veio` : 'Reserva confirmada de novo'
    if (await run(() => supabase.rpc('set_reservation_status', { p_id: r.id, p_status: status }), msg)) day.reload()
  }

  if (day.loading && !d) return <SkeletonList rows={3} label="Carregando as reservas…" />
  if (day.error && !d) return <Empty title="Não foi possível carregar as reservas" action={<Button variant="secondary" onClick={day.reload}>Tentar de novo</Button>}>Verifique a conexão e tente de novo.</Empty>
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Dia das reservas">
          <Button variant="secondary" aria-label="Dia anterior" onClick={() => setDate(addDays(current, -1))}><ChevronLeft className="size-4" aria-hidden /></Button>
          <span className="min-w-28 text-center text-base font-semibold" aria-live="polite">{current ? `${dayLabel(current, today)}${current === today || current === addDays(today, 1) ? ` · ${shortDate(current)}` : ''}` : ''}</span>
          <Button variant="secondary" aria-label="Próximo dia" onClick={() => setDate(addDays(current, 1))}><ChevronRight className="size-4" aria-hidden /></Button>
          {current !== today && <Button variant="ghost" onClick={() => setDate(today)}>Hoje</Button>}
          <Input type="date" aria-label="Escolher dia" className="w-auto" value={current} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-2">
          {d?.can_manage && <Button variant="secondary" onClick={() => setSettings(true)}><Settings2 className="size-4" aria-hidden />Configurar reservas</Button>}
          {canLaunch && <Button onClick={() => setEditing('new')}><CalendarPlus className="size-4" aria-hidden />Nova reserva</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Confirmadas" value={counts.booked} />
        <Stat label="Pessoas esperadas" value={counts.guests} />
        <Stat label="Sentaram" value={counts.seated} />
        <Stat label="Não vieram" value={counts.no_show} />
      </div>

      {!list.length ? (
        <Empty icon={CalendarClock} title={`Nenhuma reserva para ${current ? dayLabel(current, today).toLowerCase() : 'este dia'}`}
          action={canLaunch ? <Button onClick={() => setEditing('new')}>Nova reserva</Button> : undefined}>
          A reserva separa a mesa no horário escolhido; na chegada do cliente, use "Sentar" para abrir a comanda.
        </Empty>
      ) : (
        <ul className="space-y-2" aria-label="Reservas do dia">
          {list.map((r) => (
            <li key={r.id}>
              <ReservationCard r={r} now={now} canLaunch={canLaunch} today={today} storeName={t.tenant.name}
                onSeat={() => setSeating(r)} onEdit={() => setEditing(r)} onStatus={(s) => setStatus(r, s)} />
            </li>
          ))}
        </ul>
      )}
      {d && !d.can_contact && list.length > 0 && <p className="text-xs text-stone-500">Telefone e e-mail dos clientes aparecem só para quem pode ver clientes.</p>}

      {editing && d && <ReservationFormModal reservation={editing === 'new' ? null : editing} canContact={d.can_contact} today={d.today} maxDate={d.max_date}
        initialDate={current && current >= d.today ? current : d.today} onClose={() => setEditing(null)}
        onSaved={(dt) => { setEditing(null); if (dt !== current) setDate(dt); else day.reload() }} />}
      {seating && <SeatDialog r={seating} tables={tables} onClose={() => setSeating(null)} onSeated={(sid) => { setSeating(null); day.reload(); onSeated(sid) }} />}
      {settings && d && <SettingsDialog current={d.settings} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); day.reload() }} />}
    </div>
  )
}

function ReservationCard({ r, now, canLaunch, today, storeName, onSeat, onEdit, onStatus }:
  { r: Reservation; now: number; canLaunch: boolean; today: string; storeName: string; onSeat: () => void; onEdit: () => void; onStatus: (s: 'cancelled' | 'no_show' | 'booked') => void }) {
  const st = RESERVATION_STATUS[r.status]
  const started = now >= new Date(r.starts_at).getTime()
  const wa = r.status === 'booked' ? reservationWhatsappUrl(r, storeName, today) : null
  const summary = `${r.time}, ${r.customer_name}, ${r.guests} ${r.guests > 1 ? 'pessoas' : 'pessoa'}, ${r.table_label}, ${r.late ? 'atrasada' : st.label.toLowerCase()}`
  return (
    <article aria-label={summary} className={cn('flex flex-col gap-3 rounded-card border p-3 sm:flex-row sm:items-center',
      r.status === 'booked' ? (r.late ? 'border-warning-300 bg-warning-50/50' : 'border-line bg-white') : 'border-line bg-stone-50 text-stone-600')}>
      <div className="flex min-w-0 flex-1 gap-3">
        <div className="tabular w-14 shrink-0 text-lg font-bold leading-tight text-ink">{r.time}<span className="block text-xs font-normal text-stone-500">até {r.end_time}</span></div>
        <div className="min-w-0 space-y-1">
          <p className="truncate font-semibold text-ink">{r.customer_name}</p>
          <p className="text-sm text-stone-600">{r.guests} {r.guests > 1 ? 'pessoas' : 'pessoa'} · {r.table_label}{r.customer_phone ? ` · ${r.customer_phone}` : ''}</p>
          {r.customer_email && <p className="truncate text-xs text-stone-500">{r.customer_email}</p>}
          {r.notes && <p className="text-sm text-stone-700">{r.notes}</p>}
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={st.tone}>{st.label}</Badge>
            {r.late && <Badge tone="amber">Atrasada</Badge>}
            {r.status === 'booked' && r.table_busy && <Badge tone="amber">{r.table_label} ocupada agora</Badge>}
            {r.customer_linked && <Badge>Cliente cadastrado</Badge>}
          </div>
        </div>
      </div>
      {canLaunch && (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {r.status === 'booked' && r.can_seat && <Button className="min-h-11" onClick={onSeat}>Sentar</Button>}
          {r.status === 'booked' && <Button variant="secondary" className="min-h-11" onClick={onEdit}>Editar</Button>}
          {r.status === 'booked' && started && <Button variant="secondary" className="min-h-11" onClick={() => onStatus('no_show')}>Não veio</Button>}
          {r.status === 'booked' && <Button variant="ghost" className="min-h-11" onClick={() => onStatus('cancelled')}>Cancelar</Button>}
          {(r.status === 'cancelled' || r.status === 'no_show') && new Date(r.ends_at).getTime() > now &&
            <Button variant="ghost" className="min-h-11" onClick={() => onStatus('booked')}>Desfazer</Button>}
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-sm font-medium text-success-700 hover:bg-success-50">
            <MessageCircle className="size-4" aria-hidden />WhatsApp</a>}
        </div>
      )}
    </article>
  )
}

const emptyForm = (date: string): ReservationForm => ({ name: '', email: '', phone: '', guests: '2', date, time: '', table: '', notes: '' })

/** Formulário "Nova reserva" / "Editar reserva", na ordem combinada para o celular. */
export function ReservationFormModal({ reservation, canContact, today, maxDate, initialDate, onClose, onSaved }:
  { reservation: Reservation | null; canContact: boolean; today: string; maxDate: string; initialDate: string; onClose: () => void; onSaved: (date: string) => void }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const run = useAction()
  const toast = useToast()
  const editing = !!reservation
  const [form, setForm] = useState<ReservationForm>(() => reservation ? {
    name: reservation.customer_name, email: reservation.customer_email ?? '', phone: reservation.customer_phone ?? '', guests: String(reservation.guests),
    date: reservation.date, time: reservation.time, table: '', notes: reservation.notes ?? '' } : emptyForm(initialDate))
  const [fetched, setFetched] = useState<SlotsResult | null>(null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const set = (p: Partial<ReservationForm>) => setForm((f) => ({ ...f, ...p }))
  const showContact = !editing || canContact
  const issues = reservationIssues(showContact ? form : { ...form, email: '', phone: '' }, phoneIssue)
  const guestsOk = !issues.guests
  const guests = Number(form.guests)
  const query = guestsOk && /^\d{4}-\d{2}-\d{2}$/.test(form.date)
  // só vale a resposta do dia e das pessoas que estão no formulário agora
  const slots = query && fetched && fetched.date === form.date && fetched.guests === guests ? fetched : null
  const loadingSlots = query && !slots

  // Horários livres para o dia e as pessoas (com uma pequena espera enquanto digita).
  useEffect(() => {
    if (!query) return
    let alive = true
    const h = setTimeout(async () => {
      const { data, error } = await supabase.rpc('reservation_slots', { p_tenant: tid, p_date: form.date, p_guests: guests, p_exclude: reservation?.id ?? null })
      if (!alive) return
      const res = error ? ({ date: form.date, guests, slots: [], reason: 'error' } as unknown as SlotsResult) : (data as SlotsResult)
      setFetched(res)
      setForm((f) => {
        // na edição, o horário atual continua valendo mesmo que já tenha passado
        if (reservation && f.date === reservation.date && f.time === reservation.time && !res.slots.some((s) => s.time === f.time)) return f
        const k = keepChoice(res.slots, f.time, f.table)
        return k.time === f.time && k.table === f.table ? f : { ...f, ...k }
      })
    }, 250)
    return () => { alive = false; clearTimeout(h) }
  }, [tid, form.date, guests, query, reservation])

  const list = slots?.slots ?? []
  const keepsOld = !!reservation && form.date === reservation.date && !list.some((s) => s.time === reservation.time)
  const freeTables = tablesAt(list, form.time)
  const noSlots = !!slots && !list.length && !keepsOld
  const err = (k: keyof ReservationForm) => (tried ? issues[k] : undefined)

  async function save() {
    setTried(true)
    if (Object.keys(issues).length) return
    setSaving(true)
    const r = await run(() => supabase.rpc('save_reservation', {
      p_tenant: tid, p_id: reservation?.id ?? null, p_customer_name: form.name.trim(), p_guests: guests, p_date: form.date, p_time: form.time,
      p_table: form.table || null,
      p_customer_phone: showContact ? (editing ? form.phone.trim() : form.phone.trim() || null) : null,
      p_customer_email: showContact ? (editing ? form.email.trim() : form.email.trim() || null) : null,
      p_notes: editing ? form.notes.trim() : form.notes.trim() || null,
    }))
    setSaving(false)
    if (r) {
      const saved = r as { table_label: string; time: string }
      toast(`${editing ? 'Reserva alterada' : 'Reserva confirmada'} · ${saved.table_label} às ${saved.time}`)
      onSaved(form.date)
    }
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Editar reserva' : 'Nova reserva'}
      footer={
        <div className="flex w-full flex-col gap-2 sm:flex-row-reverse">
          <Button className="min-h-12 w-full text-base sm:w-auto" loading={saving} onClick={save}>{editing ? 'Salvar reserva' : 'Reservar mesa'}</Button>
          <Button variant="ghost" className="min-h-11 w-full sm:w-auto" onClick={onClose}>Cancelar</Button>
        </div>}>
      <Field label="Nome do cliente" error={err('name')}>
        <Input autoComplete="off" maxLength={120} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Ana Souza" />
      </Field>
      {showContact ? (
        <>
          <Field label="E-mail (opcional)" error={err('email')} hint="Fica registrado para contato. O ORDENA não envia e-mail de reserva.">
            <Input type="email" inputMode="email" autoComplete="off" maxLength={254} value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="nome@exemplo.com" />
          </Field>
          <Field label="Telefone (opcional)" error={err('phone')} hint="Liga ao cliente já cadastrado; não cria cadastro.">
            <Input type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={form.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="(41) 99999-0000" />
          </Field>
        </>
      ) : <p className="text-xs text-stone-500">Telefone e e-mail ficam como estão (aparecem só para quem pode ver clientes).</p>}
      <Field label="Pessoas" error={err('guests') ?? (form.guests && issues.guests ? issues.guests : undefined)}>
        <Input type="number" inputMode="numeric" min={1} max={99} value={form.guests} onChange={(e) => set({ guests: e.target.value })} />
      </Field>
      <Field label="Dia" error={err('date')}>
        <Input type="date" min={today} max={maxDate} value={form.date} onChange={(e) => set({ date: e.target.value })} />
      </Field>
      <Field label="Horário" error={err('time')}
        hint={loadingSlots ? 'Buscando horários livres…' : noSlots ? slotsMessage(slots!.reason, slots!.max_date) : slots ? `Só aparecem horários com mesa livre para ${guests} ${guests > 1 ? 'pessoas' : 'pessoa'}.` : undefined}>
        <Select value={form.time} disabled={loadingSlots && !list.length} onChange={(e) => set({ time: e.target.value, table: '' })}>
          <option value="">Escolha um horário</option>
          {keepsOld && <option value={reservation!.time}>{reservation!.time} (horário atual)</option>}
          {list.map((s) => <option key={s.starts_at} value={s.time}>{s.time}</option>)}
        </Select>
      </Field>
      <Field label="Mesa (opcional)" hint={form.time ? 'Automática: a menor mesa livre que comporta as pessoas.' : 'Escolha o horário para ver as mesas livres.'}>
        <Select value={form.table} disabled={!form.time} onChange={(e) => set({ table: e.target.value })}>
          <option value="">{editing ? 'Automática (mantém a mesa atual se servir)' : 'Automática'}</option>
          {freeTables.map((x) => <option key={x.id} value={x.id}>{tableOptionLabel(x)}</option>)}
        </Select>
      </Field>
      <Field label="Observação" error={err('notes')}>
        <Input maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Ex.: aniversário, cadeira para criança" />
      </Field>
    </Modal>
  )
}

function SeatDialog({ r, tables, onClose, onSeated }: { r: Reservation; tables: FreeTable[]; onClose: () => void; onSeated: (sessionId: string) => void }) {
  const run = useAction()
  const reserved = tables.find((x) => x.id === r.table_id)
  const busy = reserved ? reserved.busy : r.table_busy
  const options = tables.filter((x) => !x.busy && x.id !== r.table_id)
  const [table, setTable] = useState(busy ? (options[0]?.id ?? '') : r.table_id)
  const [saving, setSaving] = useState(false)
  async function seat() {
    setSaving(true)
    const res = await run(() => supabase.rpc('seat_reservation', { p_id: r.id, p_table: table && table !== r.table_id ? table : null }))
    setSaving(false)
    if (res) {
      const x = res as { session_id: string; label: string }
      onSeated(x.session_id)
    }
  }
  const chosen = table === r.table_id ? r.table_label : tables.find((x) => x.id === table)?.label
  return (
    <Modal open onClose={onClose} title={`Sentar ${r.customer_name}`}
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} disabled={!table} onClick={seat}>{chosen ? `Sentar na ${chosen}` : 'Sentar'}</Button>}>
      <p className="text-sm text-stone-600">Abre a comanda da mesa com o nome, o telefone, as pessoas e a observação da reserva. Depois é só lançar as rodadas.</p>
      {busy && <Alert tone="warning" title={`${r.table_label} ainda está ocupada`}>Feche a comanda dessa mesa ou escolha outra mesa livre.</Alert>}
      <Field label="Mesa">
        <Select value={table} onChange={(e) => setTable(e.target.value)}>
          {!busy && <option value={r.table_id}>{r.table_label} (reservada)</option>}
          {busy && <option value="">Escolha uma mesa livre</option>}
          {options.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </Select>
      </Field>
    </Modal>
  )
}

function SettingsDialog({ current, onClose, onSaved }: { current: ReservationDay['settings']; onClose: () => void; onSaved: () => void }) {
  const t = useTenant()
  const run = useAction()
  const [duration, setDuration] = useState(String(current.duration_min))
  const [slot, setSlot] = useState(String(current.slot_min))
  const [days, setDays] = useState(String(current.max_days_ahead))
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const r = await run(() => supabase.rpc('save_reservation_settings', { p_tenant: t.tenant.tenant_id, p_duration_min: Number(duration),
      p_slot_min: Number(slot), p_max_days_ahead: Number(days) }), 'Reservas configuradas')
    setSaving(false)
    if (r) onSaved()
  }
  const opt = (vals: number[], fmt: (n: number) => string, cur: number) =>
    [...new Set([...vals, cur])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{fmt(n)}</option>)
  const hours = (n: number) => n % 60 ? `${Math.floor(n / 60) ? `${Math.floor(n / 60)} h ` : ''}${n % 60} min` : `${n / 60} h`
  return (
    <Modal open onClose={onClose} title="Configurar reservas"
      footer={<Button className="min-h-11 flex-1 sm:flex-none" loading={saving} onClick={save}>Salvar</Button>}>
      <p className="text-sm text-stone-600">Os horários oferecidos seguem o horário de funcionamento da loja, no fuso dela. Sem horários cadastrados, das 11:00 às 23:00.</p>
      <Field label="Duração de cada reserva" hint="Tempo em que a mesa fica separada.">
        <Select value={duration} onChange={(e) => setDuration(e.target.value)}>{opt([60, 90, 120, 150, 180, 240], hours, current.duration_min)}</Select>
      </Field>
      <Field label="Intervalo entre horários">
        <Select value={slot} onChange={(e) => setSlot(e.target.value)}>{opt([15, 30, 60], (n) => `De ${n} em ${n} min`, current.slot_min)}</Select>
      </Field>
      <Field label="Antecedência máxima">
        <Select value={days} onChange={(e) => setDays(e.target.value)}>{opt([7, 14, 30, 60, 90, 180], (n) => `Até ${n} dias`, current.max_days_ahead)}</Select>
      </Field>
    </Modal>
  )
}
