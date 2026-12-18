// Perfil completo do cliente (crm_customer_profile): cadastro, indicadores, preferências, cupons,
// campanhas, observações e linha do tempo.
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Gift, MessageCircle, Pencil, StickyNote, Ticket, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useAction } from '@/components/gates'
import { Badge, Button, Card, confirmAction, Empty, Input, LoadError, PageSkeleton, Select, Stat } from '@/components/ui'
import { date, dateTime, money, ORDER_STATUS } from '@/lib/format'
import { formatPhone, messageVars, renderMessage } from '@/lib/crm'
import { useCrm } from './context'
import { ContactButton, Insufficient, SegmentBadges } from './parts'
import { CustomerEditor, toEdit } from './Customers'
import { GrantCoupon } from './Coupons'
import { LoyaltyProfileCard } from './LoyaltyProfile'

interface Profile {
  customer: { id: string; notes: string | null; created_at: string; marketing_consent: boolean }
  history_allowed: boolean; avg_gap_days: number | null
  addresses: { street: string; number: string | null; complement: string | null; neighborhood: string | null; city: string | null }[]
  orders: { id: string; number: number; total: number; status: string; created_at: string; coupon_code: string | null; discount: number }[] | null
  products: { name: string; product_id: string | null; category: string | null; qty: number; orders: number; last_at: string }[] | null
  categories: { name: string; qty: number }[] | null
  coupons_granted: { at: string; code: string | null; description: string | null; expires_at: string | null; is_active: boolean | null; used: boolean }[]
  campaigns: { id: string; name: string; status: string; last_at: string; contacts: number }[]
  timeline: { at: string; kind: string; title: string; detail: string | null }[]
}
const KIND: Record<string, { label: string; tone: string }> = {
  created: { label: 'Cadastro', tone: 'blue' }, profile: { label: 'Cadastro', tone: 'blue' }, order: { label: 'Pedido', tone: 'stone' },
  delivered: { label: 'Compra concluída', tone: 'green' }, cancelled: { label: 'Cancelado', tone: 'red' }, coupon_used: { label: 'Cupom usado', tone: 'orange' },
  coupon: { label: 'Cupom atribuído', tone: 'orange' }, campaign: { label: 'Campanha', tone: 'blue' }, whatsapp: { label: 'Contato', tone: 'green' },
  birthday: { label: 'Aniversário', tone: 'orange' }, call: { label: 'Ligação', tone: 'green' }, note: { label: 'Observação', tone: 'stone' },
  complaint: { label: 'Reclamação', tone: 'red' }, feedback: { label: 'Elogio', tone: 'green' },
}

export default function Profile() {
  const { id = '' } = useParams()
  const crm = useCrm()
  const t = useTenant()
  const run = useAction()
  const nav = useNavigate()
  const c = crm.byId.get(id)
  const p = useData<Profile>(() => supabase.rpc('crm_customer_profile', { p_customer: id }), [id])
  const [editing, setEditing] = useState(false)
  const [granting, setGranting] = useState(false)
  const [note, setNote] = useState('')
  const [noteType, setNoteType] = useState('note')
  const base = `/app/${t.tenant.slug}/crm`
  if (!c) return <Empty title="Cliente não encontrado">Ele pode ter sido excluído. <Link className="underline" to={`${base}/clientes`}>Voltar para clientes</Link></Empty>
  if (p.error && !p.data) return <LoadError message={p.error} onRetry={p.reload} />
  if (!p.data) return <PageSkeleton label="Carregando perfil…" stats={4} rows={4} />
  const d = p.data
  const refresh = () => { void p.reload(); void crm.reload() }
  const hello = renderMessage('Olá, {{nome_cliente}}! Aqui é da {{nome_loja}}.', messageVars(c, { name: crm.storeName, link: crm.storeLink }, null, crm.tz))
  const enoughPrefs = c.orders_count >= 2
  return (
    <div className="space-y-5" data-testid="crm-profile">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" onClick={() => nav(-1)} className="mb-1 inline-flex items-center gap-1 text-sm text-stone-600 hover:text-ink"><ArrowLeft className="size-4" aria-hidden />Voltar</button>
          <h2 className="text-xl font-semibold text-ink" data-testid="crm-profile-name">{c.name}</h2>
          <p className="text-sm text-stone-600">{formatPhone(c.phone)}{c.email && ` · ${c.email}`}{c.birth_date && ` · nascimento ${date(c.birth_date + 'T12:00:00')}`}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2"><SegmentBadges c={c} max={6} />
            {c.consent ? <Badge tone="green">autoriza contato</Badge> : <Badge>sem autorização de marketing</Badge>}
            {c.tags.map((tg) => <Badge key={tg}>{tg}</Badge>)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ContactButton c={c} message={hello} marketing={false} label="Abrir conversa" note="Conversa aberta pelo perfil do cliente" onLogged={refresh} />
          {t.can('crm.edit') && t.can('coupons.manage') && <Button variant="secondary" onClick={() => setGranting(true)}><Ticket className="size-4" aria-hidden />Atribuir cupom</Button>}
          {t.can('customers.edit') && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden />Editar</Button>}
          {t.can('customers.delete') && <Button variant="ghost" onClick={async () => {
            if (!await confirmAction({ title: `Excluir os dados de ${c.name}?`, message: 'Direito de exclusão (LGPD).\n\nO cadastro, endereços e histórico de contato serão apagados. Nos pedidos, nome, telefone, endereço e observações serão anonimizados; valores e itens ficam para a contabilidade. Não é possível desfazer.', confirmLabel: 'Excluir dados', tone: 'danger' })) return
            if (await run(() => supabase.rpc('erase_customer', { p_customer: c.id }), 'Dados do cliente excluídos') !== undefined) { await crm.reload(); nav(`${base}/clientes`) }
          }}><Trash2 className="size-4" aria-hidden />Excluir (LGPD)</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Pedidos" value={c.orders_count} hint={c.first_order_at ? `desde ${date(c.first_order_at)}` : 'nenhum ainda'} />
        <Stat label="Total gasto" value={money(c.total_spent)} />
        <Stat label="Ticket médio" value={c.avgTicket === null ? '—' : money(c.avgTicket)} />
        <Stat label="Frequência" value={c.avgGap === null ? '—' : `${String(c.avgGap).replace('.', ',')} dias`} hint={c.avgGap === null ? 'Precisa de 2+ pedidos' : 'entre pedidos'} />
        <Stat label="Último pedido" value={c.last_order_at ? date(c.last_order_at) : '—'} hint={c.daysSince !== null ? `há ${c.daysSince} dia${c.daysSince === 1 ? '' : 's'}` : undefined} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Produtos e preferências">
          {!d.history_allowed ? <Insufficient>Seu perfil não tem acesso ao histórico de compras.</Insufficient>
            : !enoughPrefs ? <Insufficient>Preferências aparecem a partir de 2 pedidos (para não tirar conclusão de uma compra só).</Insufficient> : (
            <div className="space-y-3">
              <ul className="divide-y divide-stone-100 text-sm" data-testid="crm-profile-products">
                {d.products!.slice(0, 8).map((x) => (
                  <li key={x.name + x.product_id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0"><span className="font-medium text-ink">{x.name}</span>{x.category && <span className="text-xs text-stone-500"> · {x.category}</span>}
                      {x.orders >= 2 && <Badge tone="green">compra com frequência</Badge>}</span>
                    <span className="shrink-0 text-right text-xs text-stone-600"><span className="tabular font-semibold text-ink">{x.qty}×</span> · último {date(x.last_at)}</span>
                  </li>))}
              </ul>
              {!!d.categories?.length && <p className="text-sm"><span className="text-stone-500">Categorias preferidas: </span>{d.categories.slice(0, 3).map((x) => x.name).join(', ')}</p>}
            </div>
          )}
        </Card>
        <Card title="Observações internas" actions={t.can('crm.edit') ? undefined : null}>
          {d.customer.notes ? <p className="whitespace-pre-line text-sm text-stone-700">{d.customer.notes}</p> : <p className="text-sm text-stone-500">Sem observações no cadastro.</p>}
          {t.can('crm.edit') && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Select aria-label="Tipo de registro" className="w-36" value={noteType} onChange={(e) => setNoteType(e.target.value)}>
                <option value="note">Observação</option><option value="call">Ligação</option><option value="whatsapp">Contato WhatsApp</option>
                <option value="complaint">Reclamação</option><option value="feedback">Elogio</option></Select>
              <Input aria-label="Registro" className="min-w-0 flex-1" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: prefere entrega após 19h" />
              <Button disabled={!note.trim()} onClick={async () => {
                const { data: u } = await supabase.auth.getUser()
                const ok = await run(() => supabase.from('customer_interactions').insert({ tenant_id: t.tenant.tenant_id, customer_id: c.id, type: noteType, content: note.trim(), created_by: u.user?.id }).select(), 'Registrado')
                if (ok) { setNote(''); refresh() }
              }}><StickyNote className="size-4" aria-hidden />Registrar</Button>
            </div>
          )}
        </Card>
        <LoyaltyProfileCard c={c} onChanged={refresh} />
        <Card title="Cupons">
          {!d.coupons_granted.length && !d.orders?.some((o) => o.coupon_code) ? <p className="text-sm text-stone-500">Nenhum cupom atribuído ou usado.</p> : (
            <ul className="space-y-1.5 text-sm" data-testid="crm-profile-coupons">
              {d.coupons_granted.map((g, i) => <li key={'g' + i} className="flex flex-wrap items-center gap-2"><Gift className="size-4 text-brand-600" aria-hidden />
                <span className="font-mono font-semibold">{g.code ?? 'cupom removido'}</span><span className="text-stone-500">atribuído em {date(g.at)}</span>
                {g.used ? <Badge tone="green">usado</Badge> : g.expires_at && new Date(g.expires_at) < new Date() ? <Badge tone="red">expirado</Badge> : g.is_active === false ? <Badge>desativado</Badge> : <Badge tone="blue">disponível</Badge>}</li>)}
              {d.orders?.filter((o) => o.coupon_code && o.status !== 'cancelled').map((o) => <li key={o.id} className="text-stone-600">Usou <span className="font-mono">{o.coupon_code}</span> no pedido #{o.number} ({money(o.discount)} de desconto)</li>)}
            </ul>
          )}
        </Card>
        <Card title="Campanhas">
          {!d.campaigns.length ? <p className="text-sm text-stone-500">Ainda não participou de campanhas.</p> : (
            <ul className="space-y-1.5 text-sm">{d.campaigns.map((x) => <li key={x.id}><Link className="font-medium underline-offset-2 hover:underline" to={`${base}/campanhas/${x.id}`}>{x.name}</Link>
              <span className="text-stone-500"> · {x.contacts} contato{x.contacts === 1 ? '' : 's'} · último {date(x.last_at)}</span></li>)}</ul>
          )}
        </Card>
      </div>

      {d.history_allowed && (
        <Card title="Histórico de compras">
          {!d.orders!.length ? <p className="text-sm text-stone-500">Nenhum pedido ainda.</p> : (
            <ul className="max-h-72 divide-y divide-stone-100 overflow-y-auto text-sm" data-testid="crm-profile-orders">{d.orders!.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 py-1.5"><Link className="underline-offset-2 hover:underline" to={`/app/${t.tenant.slug}/pedidos?pedido=${o.id}`}>#{o.number} · {dateTime(o.created_at)}</Link>
                <span className="flex items-center gap-2"><Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge><span className="tabular">{money(o.total)}</span></span></li>))}</ul>
          )}
        </Card>
      )}

      <Card title="Linha do tempo">
        <ol className="relative space-y-3 border-l border-line pl-4" data-testid="crm-timeline">
          {d.timeline.map((e, i) => (
            <li key={i} className="text-sm">
              <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-white bg-stone-300" aria-hidden />
              <p className="flex flex-wrap items-center gap-2"><Badge tone={KIND[e.kind]?.tone}>{KIND[e.kind]?.label ?? e.kind}</Badge><span className="text-ink">{e.title}</span></p>
              <p className="text-xs text-stone-500">{dateTime(e.at)}{e.detail && (['order', 'delivered', 'cancelled'].includes(e.kind) ? ` · ${money(Number(e.detail))}` : e.kind === 'coupon_used' ? ` · ${money(Number(e.detail))} de desconto` : ` · ${e.detail}`)}</p>
            </li>))}
        </ol>
        {!d.history_allowed && <p className="mt-2 text-xs text-stone-500">Pedidos não aparecem: seu perfil não tem a permissão de histórico.</p>}
        <p className="mt-3 flex items-center gap-1 text-xs text-stone-500"><MessageCircle className="size-3.5" aria-hidden />O conteúdo das conversas no WhatsApp não é guardado; só o registro de que o contato foi aberto.</p>
      </Card>
      {editing && <CustomerEditor value={toEdit(c, d.customer.notes)} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh() }} />}
      {granting && <GrantCoupon customers={[c]} onClose={() => setGranting(false)} onDone={() => { setGranting(false); refresh() }} />}
    </div>
  )
}
