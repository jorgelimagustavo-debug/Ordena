// Central de clientes: busca, filtros, duplicados, cadastro e edição (crm_save_customer).
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Users } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useAction } from '@/components/gates'
import { Alert, Button, Card, Checkbox, confirmAction, Empty, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { duplicateGroups, formatPhone, normalizePhone, SEGMENT_ORDER, SEGMENTS, type CrmCustomer, type Segment } from '@/lib/crm'
import { useCrm } from './context'
import { CUSTOMER_CSV_HEAD, customerCsv, CustomerTable, ExportButton } from './parts'

export interface EditCustomer { id?: string; name: string; phone: string; email: string; birth_date: string; notes: string; tags: string; consent: boolean }
export const blankCustomer: EditCustomer = { name: '', phone: '', email: '', birth_date: '', notes: '', tags: '', consent: false }

/** Formulário de cadastro/edição; aviso de telefone parecido antes de salvar. */
export function CustomerEditor({ value, onClose, onSaved }: { value: EditCustomer; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useTenant()
  const run = useAction()
  const [f, setF] = useState(value)
  const [busy, setBusy] = useState(false)
  const save = async (allowSimilar = false) => {
    setBusy(true)
    const r = await run<{ status: string; id?: string; match?: { id: string; name: string; phone: string } }>(() => supabase.rpc('crm_save_customer', {
      p_tenant: t.tenant.tenant_id, p_customer: f.id ?? null, p_name: f.name, p_phone: f.phone, p_email: f.email || null,
      p_birth_date: f.birth_date || null, p_notes: f.notes || null, p_tags: f.tags.split(',').map((x) => x.trim()).filter(Boolean),
      p_consent: f.consent, p_allow_similar: allowSimilar }))
    setBusy(false)
    if (!r) return
    if (r.status === 'similar' && r.match) {
      const go = await confirmAction({ title: 'Telefone parecido com outro cadastro',
        message: `${r.match.name} (${formatPhone(r.match.phone)}) tem o mesmo DDD e final de número. Pode ser a mesma pessoa, com ou sem o 9.\n\nSalvar mesmo assim como cliente separado?`,
        confirmLabel: 'Salvar mesmo assim' })
      if (go) await save(true)
      return
    }
    if (r.id) onSaved(r.id)
  }
  const set = (k: keyof EditCustomer) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal open onClose={onClose} title={f.id ? 'Editar cliente' : 'Novo cliente'}
      footer={<Button onClick={() => void save()} disabled={busy || f.name.trim().length < 2 || normalizePhone(f.phone).length < 10}>Salvar</Button>}>
      <Field label="Nome completo"><Input value={f.name} onChange={set('name')} maxLength={120} autoComplete="off" /></Field>
      <Field label="Telefone / WhatsApp" hint="Com DDD. O 55 do Brasil entra sozinho."><Input value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="off" /></Field>
      <Field label="E-mail (opcional)"><Input type="email" value={f.email} onChange={set('email')} autoComplete="off" /></Field>
      <Field label="Data de nascimento (opcional)" hint="Só se o cliente informar. Usada nos aniversariantes."><Input type="date" value={f.birth_date} onChange={set('birth_date')} max={new Date().toISOString().slice(0, 10)} /></Field>
      <Field label="Etiquetas" hint="Separadas por vírgula"><Input value={f.tags} onChange={set('tags')} /></Field>
      <Field label="Observações internas" hint="Visíveis só para a equipe."><Textarea value={f.notes} onChange={set('notes')} maxLength={2000} /></Field>
      <Checkbox label="O cliente autorizou receber mensagens de marketing (LGPD)" checked={f.consent} onChange={(v) => setF({ ...f, consent: v })} />
    </Modal>
  )
}

export const toEdit = (c: CrmCustomer, notes: string | null = null): EditCustomer => ({ id: c.id, name: c.name, phone: c.phone, email: c.email ?? '',
  birth_date: c.birth_date ?? '', notes: notes ?? '', tags: c.tags.join(', '), consent: c.consent })

export default function Customers() {
  const crm = useCrm()
  const t = useTenant()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const seg = (params.get('segmento') as Segment | null) ?? ''
  const [filter, setFilter] = useState<'all' | 'consent' | 'no_orders' | 'duplicates' | 'with_birthday'>('all')
  const [edit, setEdit] = useState<EditCustomer | null>(null)
  const dupes = useMemo(() => duplicateGroups(crm.customers), [crm.customers])
  const dupeIds = useMemo(() => new Set(dupes.flat().map((c) => c.id)), [dupes])
  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return crm.customers.filter((c) => (!term || c.name.toLowerCase().includes(term) || (digits.length >= 3 && c.phone.includes(digits)))
      && (!seg || c.segments.includes(seg))
      && (filter === 'all' || (filter === 'consent' && c.consent) || (filter === 'no_orders' && !c.orders_count)
        || (filter === 'duplicates' && dupeIds.has(c.id)) || (filter === 'with_birthday' && !!c.birth_date)))
  }, [crm.customers, q, seg, filter, dupeIds])
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Buscar cliente" placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />
        <Select aria-label="Segmento" value={seg} className="w-44" onChange={(e) => { const v = e.target.value; setParams(v ? { segmento: v } : {}, { replace: true }) }}>
          <option value="">Todos os segmentos</option>
          {SEGMENT_ORDER.map((s) => <option key={s} value={s}>{SEGMENTS[s].label}</option>)}
        </Select>
        <Select aria-label="Filtro" value={filter} className="w-52" onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">Todos</option><option value="consent">Autorizam contato</option><option value="no_orders">Sem pedidos</option>
          <option value="with_birthday">Com data de nascimento</option><option value="duplicates">Possíveis duplicados ({dupeIds.size})</option>
        </Select>
        <div className="ml-auto flex gap-2">
          <ExportButton kind="customers" filename="clientes.csv" head={CUSTOMER_CSV_HEAD} rows={() => customerCsv(list)} />
          {t.can('customers.create') && <Button onClick={() => setEdit(blankCustomer)}>Novo cliente</Button>}
        </div>
      </div>
      {dupes.length > 0 && filter !== 'duplicates' && (
        <Alert tone="warning" title={`${dupes.length} possível${dupes.length === 1 ? '' : 'is'} cadastro${dupes.length === 1 ? '' : 's'} duplicado${dupes.length === 1 ? '' : 's'}`}
          action={<Button variant="secondary" onClick={() => setFilter('duplicates')}>Ver</Button>}>
          Mesmo DDD e mesmo final de telefone (com ou sem o 9). Confira e ajuste o cadastro certo.
        </Alert>
      )}
      <p className="text-sm text-stone-600" data-testid="crm-customers-count">{list.length} cliente{list.length === 1 ? '' : 's'}</p>
      {!crm.customers.length ? <Empty icon={Users} title="Nenhum cliente ainda">Os clientes entram sozinhos a cada pedido feito pela loja; você também pode cadastrar.</Empty>
        : !list.length ? <Card><p className="text-sm text-stone-600">Nenhum cliente com esses filtros.</p></Card>
        : <CustomerTable list={list} />}
      {edit && <CustomerEditor value={edit} onClose={() => setEdit(null)} onSaved={(id) => { const isNew = !edit.id; setEdit(null); void crm.reload()
        if (isNew) nav(`/app/${t.tenant.slug}/crm/clientes/${id}`) }} />}
    </div>
  )
}
