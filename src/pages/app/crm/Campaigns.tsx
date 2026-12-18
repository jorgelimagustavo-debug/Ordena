// Campanhas de relacionamento: público, mensagem com variáveis, cupom opcional e envio MANUAL pelo WhatsApp
// (abre a conversa com o texto pronto; nada é disparado em massa). O modelo guarda público + mensagem + status,
// pronto para um futuro envio pela WhatsApp Business Platform oficial (templates aprovados).
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Megaphone } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useAction } from '@/components/gates'
import { Alert, Badge, Button, ButtonLink, Card, confirmAction, Empty, Field, Input, LoadError, PageSkeleton, Select, Stat, Table, Textarea } from '@/components/ui'
import { date, dateTime, money } from '@/lib/format'
import { AUDIENCES, audienceLabel, audienceOf, contactable, formatPhone, messageVars, renderMessage, unknownVariables, VARIABLE_HELP, VARIABLES,
  type Audience, type AudienceParams, type BirthdayRange, type CrmCustomer } from '@/lib/crm'
import { useCrm } from './context'
import { ContactButton, ExportButton } from './parts'
import { couponLabel, useCoupons, usable } from './Coupons'
import { RECOVERY_TEXT } from './Recovery'
import { BIRTHDAY_TEXT } from './Birthdays'

type Status = 'draft' | 'active' | 'finished' | 'archived'
export interface Campaign { id: string; name: string; description: string | null; audience: Audience; audience_params: AudienceParams; message: string
  coupon_id: string | null; status: Status; created_at: string; updated_at: string }
const STATUS: Record<Status, { label: string; tone: string }> = {
  draft: { label: 'Rascunho', tone: 'stone' }, active: { label: 'Em andamento', tone: 'green' }, finished: { label: 'Encerrada', tone: 'blue' }, archived: { label: 'Arquivada', tone: 'stone' },
}
const DEFAULT_TEXT = 'Oi, {{nome_cliente}}! Aqui é da {{nome_loja}}. Temos novidades para você: {{link_loja}}'
const COLS = 'id, name, description, audience, audience_params, message, coupon_id, status, created_at, updated_at'

function useProducts() {
  const t = useTenant()
  return useData<{ id: string; name: string }[]>(() => supabase.from('products').select('id, name').eq('tenant_id', t.tenant.tenant_id).order('name').limit(500), [t.tenant.tenant_id])
}
function useProductBuyers(productId: string | null | undefined) {
  const t = useTenant()
  const q = useData<{ customer_id: string }[]>(() => productId ? supabase.rpc('crm_product_buyers', { p_tenant: t.tenant.tenant_id, p_product: productId })
    : Promise.resolve({ data: [], error: null }), [t.tenant.tenant_id, productId])
  return useMemo(() => new Set((q.data ?? []).map((x) => x.customer_id)), [q.data])
}

export default function Campaigns() {
  const t = useTenant()
  const q = useData<Campaign[]>(() => supabase.from('crm_campaigns').select(COLS).eq('tenant_id', t.tenant.tenant_id).order('created_at', { ascending: false }).limit(200), [t.tenant.tenant_id])
  const base = `/app/${t.tenant.slug}/crm/campanhas`
  if (q.loading && !q.data) return <PageSkeleton label="Carregando campanhas" rows={4} />
  if (q.error && !q.data) return <LoadError message={q.error} onRetry={q.reload} />
  const list = q.data ?? []
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-stone-600">O envio é manual: cada mensagem abre no WhatsApp com o texto pronto e o contato fica registrado.</p>
        {t.can('crm.campaigns') && <ButtonLink to={`${base}/nova`}>Nova campanha</ButtonLink>}
      </div>
      {!list.length ? <Empty icon={Megaphone} title="Nenhuma campanha ainda">Escolha um público (por exemplo, clientes inativos), escreva a mensagem e envie pelo WhatsApp.</Empty> : (
        <Table head={['Campanha', 'Público', 'Status', 'Criada em']}>
          {list.map((c) => (
            <tr key={c.id} data-testid="crm-campaign-row">
              <td className="px-3 py-2"><Link className="font-medium underline-offset-2 hover:underline" to={`${base}/${c.id}`}>{c.name}</Link>
                {c.description && <p className="text-xs text-stone-500">{c.description}</p>}</td>
              <td className="px-3 py-2">{audienceLabel(c.audience, c.audience_params ?? {})}</td>
              <td className="px-3 py-2"><Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge></td>
              <td className="px-3 py-2">{date(c.created_at)}</td>
            </tr>))}
        </Table>
      )}
    </div>
  )
}

function initialFromUrl(sp: URLSearchParams): { audience: Audience; params: AudienceParams; message: string; name: string } {
  const a = (sp.get('publico') ?? 'inactive') as Audience
  const audience: Audience = a in AUDIENCES ? a : 'inactive'
  const params: AudienceParams = {}
  if (sp.get('categoria')) params.tier = sp.get('categoria')
  if (sp.get('dias')) params.min_days = Math.max(1, Number(sp.get('dias')) || 30)
  if (sp.get('faixa')) params.range = sp.get('faixa') as BirthdayRange
  const ids = sp.get('clientes')?.split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 2000)
  if (ids?.length) params.customer_ids = ids
  if (audience === 'recovery' && !params.min_days) params.min_days = 30
  if (audience === 'birthday' && !params.range) params.range = 'month'
  const message = audience === 'recovery' || audience === 'inactive' || audience === 'at_risk' ? RECOVERY_TEXT : audience === 'birthday' ? BIRTHDAY_TEXT : DEFAULT_TEXT
  return { audience, params, message, name: audienceLabel(audience, params).slice(0, 80) }
}

export function CampaignEditor({ initial, onSaved, onCancel }: { initial?: Campaign; onSaved: (id: string) => void; onCancel: () => void }) {
  const crm = useCrm()
  const t = useTenant()
  const run = useAction()
  const [sp] = useSearchParams()
  const seed = useMemo(() => initialFromUrl(sp), [sp])
  const [f, setF] = useState({ name: initial?.name ?? seed.name, description: initial?.description ?? '', audience: initial?.audience ?? seed.audience,
    params: initial?.audience_params ?? seed.params, message: initial?.message ?? seed.message, coupon_id: initial?.coupon_id ?? '', status: initial?.status ?? 'draft' as Status })
  const products = useProducts()
  const coupons = useCoupons()
  const buyers = useProductBuyers(f.audience === 'product' ? f.params.product_id : null)
  const recipients = audienceOf(f.audience, f.params, crm.customers, { today: crm.today, productBuyers: buyers })
  const ok = recipients.filter((c) => contactable(c) === 'ok')
  const coupon = (coupons.data ?? []).find((c) => c.id === f.coupon_id)
  const unknown = unknownVariables(f.message)
  const sample = ok[0] ?? recipients[0] ?? null
  const preview = renderMessage(f.message, messageVars(sample ?? { name: 'Maria Silva', last_order_at: new Date().toISOString() },
    { name: crm.storeName, link: crm.storeLink }, coupon?.code ?? null, crm.tz))
  const setP = (p: Partial<AudienceParams>) => setF({ ...f, params: { ...f.params, ...p } })
  const valid = f.name.trim().length >= 1 && f.message.trim().length >= 1 && f.message.length <= 1000 && !unknown.length
    && (f.audience !== 'product' || !!f.params.product_id) && (!f.message.includes('{{cupom}}') || !!f.coupon_id)
  const save = async () => {
    const row = { name: f.name.trim(), description: f.description.trim() || null, audience: f.audience, audience_params: f.params, message: f.message.trim(),
      coupon_id: f.coupon_id || null, status: f.status }
    const r = initial
      ? await run<Campaign[]>(() => supabase.from('crm_campaigns').update(row).eq('id', initial.id).select('id'), 'Campanha salva')
      : await run<Campaign[]>(() => supabase.from('crm_campaigns').insert({ ...row, tenant_id: t.tenant.tenant_id }).select('id'), 'Campanha criada')
    if (r?.[0]) onSaved(r[0].id)
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <Card title={initial ? 'Editar campanha' : 'Nova campanha'}>
        <div className="space-y-3">
          <Field label="Nome"><Input value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="crm-campaign-name" /></Field>
          <Field label="Descrição (opcional)"><Input value={f.description} maxLength={500} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Público"><Select value={f.audience} data-testid="crm-campaign-audience" onChange={(e) => {
              const a = e.target.value as Audience
              setF({ ...f, audience: a, params: { ...(a === 'recovery' ? { min_days: 30 } : a === 'birthday' ? { range: 'month' as BirthdayRange } : {}), customer_ids: f.params.customer_ids } })
            }}>{(Object.keys(AUDIENCES) as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCES[a]}</option>)}</Select></Field>
            {f.audience === 'vip' && <Field label="Categoria"><Select value={f.params.tier ?? ''} onChange={(e) => setP({ tier: e.target.value || null })}>
              <option value="">Todas</option>{crm.settings.vip_tiers.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}</Select></Field>}
            {f.audience === 'recovery' && <Field label="Sem comprar há (dias)"><Input type="number" min={1} max={730} value={f.params.min_days ?? 30} onChange={(e) => setP({ min_days: Math.max(1, Number(e.target.value) || 1) })} /></Field>}
            {f.audience === 'birthday' && <Field label="Período"><Select value={f.params.range ?? 'month'} onChange={(e) => setP({ range: e.target.value as BirthdayRange })}>
              <option value="day">Hoje</option><option value="week">Próximos 7 dias</option><option value="month">Este mês</option></Select></Field>}
            {f.audience === 'product' && <Field label="Produto"><Select value={f.params.product_id ?? ''} onChange={(e) => setP({ product_id: e.target.value || null,
              product_name: products.data?.find((p) => p.id === e.target.value)?.name ?? null })}>
              <option value="">Escolha…</option>{(products.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
          </div>
          {!!f.params.customer_ids?.length && <Alert tone="info" action={<Button variant="ghost" onClick={() => setP({ customer_ids: undefined })}>Usar o público todo</Button>}>
            Só os {f.params.customer_ids.length} clientes selecionados.</Alert>}
          <Field label="Mensagem" hint={`${f.message.length}/1000 · variáveis: ${VARIABLES.map((v) => `{{${v}}}`).join(' ')}`}
            error={unknown.length ? `Variável desconhecida: ${unknown.map((v) => `{{${v}}}`).join(', ')}` : undefined}>
            <Textarea rows={5} value={f.message} maxLength={1000} onChange={(e) => setF({ ...f, message: e.target.value })} data-testid="crm-campaign-message" />
          </Field>
          <div className="flex flex-wrap gap-1">{VARIABLES.map((v) => (
            <button key={v} type="button" title={VARIABLE_HELP[v]} className="rounded-full border border-line px-2 py-0.5 text-xs hover:bg-stone-100"
              onClick={() => setF({ ...f, message: `${f.message}${f.message.endsWith(' ') || !f.message ? '' : ' '}{{${v}}}` })}>+ {v}</button>))}</div>
          <Field label="Cupom (opcional)" hint={t.can('coupons.view') ? 'Cupons ativos da loja. Crie em Cupons ou no perfil do cliente.' : 'Sem permissão para ver cupons.'}
            error={f.message.includes('{{cupom}}') && !f.coupon_id ? 'A mensagem usa {{cupom}}: escolha um cupom.' : undefined}>
            <Select value={f.coupon_id} onChange={(e) => setF({ ...f, coupon_id: e.target.value })} data-testid="crm-campaign-coupon">
              <option value="">Sem cupom</option>
              {(coupons.data ?? []).filter((c) => usable(c) || c.id === f.coupon_id).map((c) => <option key={c.id} value={c.id}>{c.code} · {couponLabel(c)}{c.expires_at ? ` · até ${date(c.expires_at)}` : ''}</option>)}
            </Select></Field>
          <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Status })}>
            {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}</Select></Field>
          <div className="flex gap-2"><Button disabled={!valid} onClick={() => void save()} data-testid="crm-campaign-save">Salvar campanha</Button>
            <Button variant="ghost" onClick={onCancel}>Cancelar</Button></div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card title="Pré-visualização">
          <div className="whitespace-pre-wrap rounded-card bg-success-50 p-3 text-sm text-stone-800" data-testid="crm-campaign-preview">{preview || '—'}</div>
          <p className="mt-2 text-xs text-stone-500">{sample ? `Exemplo com os dados de ${sample.name.split(' ')[0]}.` : 'Exemplo com um cliente fictício só para visualização (nada é gravado).'}</p>
        </Card>
        <Card title="Público">
          <p className="tabular text-2xl font-semibold" data-testid="crm-campaign-audience-count">{recipients.length}</p>
          <p className="text-sm text-stone-600">{ok.length} podem receber (autorizaram contato e têm WhatsApp válido).</p>
          {recipients.length > ok.length && <p className="text-xs text-stone-500">{recipients.filter((c) => contactable(c) === 'no_consent').length} sem autorização · {recipients.filter((c) => contactable(c) === 'invalid_phone').length} com WhatsApp inválido.</p>}
        </Card>
      </div>
    </div>
  )
}

export function NewCampaign() {
  const nav = useNavigate()
  const t = useTenant()
  const base = `/app/${t.tenant.slug}/crm/campanhas`
  if (!t.can('crm.campaigns')) return <Alert tone="warning">Você não tem permissão para criar campanhas.</Alert>
  return <CampaignEditor onSaved={(id) => nav(`${base}/${id}`)} onCancel={() => nav(base)} />
}

interface Results { contacted: number; contacts: number; contacted_ids: string[]; buyers: number; orders: number; revenue: number; coupon_uses: number | null; coupon_uses_contacted: number | null }

export function CampaignDetail() {
  const { id = '' } = useParams()
  const crm = useCrm()
  const t = useTenant()
  const run = useAction()
  const nav = useNavigate()
  const [editing, setEditing] = useState(false)
  const [onlyPending, setOnlyPending] = useState(false)
  const q = useData<Campaign>(() => supabase.from('crm_campaigns').select(COLS).eq('id', id).eq('tenant_id', t.tenant.tenant_id).single(), [id, t.tenant.tenant_id])
  const res = useData<Results>(() => supabase.rpc('crm_campaign_results', { p_campaign: id }), [id])
  const coupons = useCoupons()
  const c = q.data
  const buyers = useProductBuyers(c?.audience === 'product' ? c.audience_params?.product_id : null)
  const base = `/app/${t.tenant.slug}/crm/campanhas`
  if (q.loading && !c) return <PageSkeleton label="Carregando campanha" rows={4} />
  if (!c) return <LoadError message={q.error ?? 'Campanha não encontrada'} onRetry={q.reload} />
  if (editing) return <CampaignEditor initial={c} onSaved={() => { setEditing(false); void q.reload() }} onCancel={() => setEditing(false)} />
  const coupon = (coupons.data ?? []).find((x) => x.id === c.coupon_id)
  const contacted = new Set(res.data?.contacted_ids ?? [])
  const all = audienceOf(c.audience, c.audience_params ?? {}, crm.customers, { today: crm.today, productBuyers: buyers })
  const list = onlyPending ? all.filter((x) => !contacted.has(x.id)) : all
  const msg = (x: CrmCustomer) => renderMessage(c.message, messageVars(x, { name: crm.storeName, link: crm.storeLink }, coupon?.code ?? null, crm.tz))
  const canSend = c.status === 'draft' || c.status === 'active'
  const reloadAll = () => { void res.reload(); void crm.reload() }
  const setStatus = async (status: Status) => { if (await run(() => supabase.from('crm_campaigns').update({ status }).eq('id', c.id).select('id'), 'Status atualizado')) void q.reload() }
  const r = res.data
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-stone-500"><Link to={base} className="underline">Campanhas</Link></p>
          <h2 className="text-lg font-semibold text-ink" data-testid="crm-campaign-title">{c.name} <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge></h2>
          <p className="text-sm text-stone-600">{audienceLabel(c.audience, c.audience_params ?? {})}{coupon ? ` · cupom ${coupon.code} (${couponLabel(coupon)})` : ''}</p>
          {c.description && <p className="text-sm text-stone-500">{c.description}</p>}
        </div>
        {t.can('crm.campaigns') && <div className="flex flex-wrap gap-2">
          {c.status === 'draft' && <Button variant="secondary" onClick={() => void setStatus('active')}>Iniciar</Button>}
          {c.status === 'active' && <Button variant="secondary" onClick={() => void setStatus('finished')}>Encerrar</Button>}
          {c.status !== 'archived' && c.status !== 'draft' && <Button variant="ghost" onClick={() => void setStatus('archived')}>Arquivar</Button>}
          <Button variant="secondary" onClick={() => setEditing(true)}>Editar</Button>
          {c.status === 'draft' && !r?.contacted && <Button variant="ghost" onClick={async () => {
            if (!await confirmAction({ title: 'Excluir rascunho?', message: 'A campanha ainda não teve contatos registrados.', confirmLabel: 'Excluir', tone: 'danger' })) return
            if (await run(() => supabase.from('crm_campaigns').delete().eq('id', c.id).select('id'), 'Campanha excluída')) nav(base)
          }}>Excluir</Button>}
        </div>}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="crm-campaign-results">
        <Stat label="Contatados" value={r ? r.contacted : '—'} hint={r ? `${r.contacts} ${r.contacts === 1 ? "mensagem aberta" : "mensagens abertas"}` : undefined} />
        <Stat label="Compraram (30 dias)" value={r ? r.buyers : '—'} hint={r && r.contacted ? `${Math.round((r.buyers / r.contacted) * 100)}% dos contatados` : undefined} />
        <Stat label="Pedidos" value={r ? r.orders : '—'} />
        <Stat label="Receita" value={r ? money(r.revenue) : '—'} />
        <Stat label="Uso do cupom" value={r?.coupon_uses ?? '—'} hint={r?.coupon_uses !== null && r?.coupon_uses !== undefined ? `${r.coupon_uses_contacted ?? 0} por contatados` : 'Sem cupom'} />
      </div>
      <p className="text-xs text-stone-500">Resultado = pedidos não cancelados dos clientes contatados nos 30 dias após o primeiro contato. Não prova causa: é um acompanhamento.</p>
      <Card title={`Destinatários (${all.length})`} actions={<div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={() => setOnlyPending(!onlyPending)}>{onlyPending ? 'Mostrar todos' : 'Só quem falta'}</Button>
        <ExportButton kind="campaign" filename={`campanha-${c.id.slice(0, 8)}.csv`} head={['Nome', 'Telefone', 'Autoriza contato', 'Contatado']}
          rows={() => all.map((x) => [x.name, formatPhone(x.phone), x.consent ? 'sim' : 'não', contacted.has(x.id) ? 'sim' : 'não'])} />
      </div>}>
        {!canSend && <Alert tone="info">Campanha {STATUS[c.status].label.toLowerCase()}: o envio está fechado.</Alert>}
        {!list.length ? <p className="text-sm text-stone-600">Nenhum destinatário{onlyPending ? ' pendente' : ''}.</p> : (
          <Table head={['Cliente', 'Último pedido', 'Situação', 'Enviar']}>
            {list.slice(0, 500).map((x) => (
              <tr key={x.id} data-testid="crm-campaign-recipient">
                <td className="px-3 py-2"><Link to={`/app/${t.tenant.slug}/crm/clientes/${x.id}`} className="font-medium underline-offset-2 hover:underline">{x.name}</Link>
                  <p className="text-xs text-stone-500">{formatPhone(x.phone)}</p></td>
                <td className="px-3 py-2">{x.last_order_at ? dateTime(x.last_order_at) : '—'}</td>
                <td className="px-3 py-2">{contacted.has(x.id) ? <Badge tone="green">contatado</Badge> : <Badge>pendente</Badge>}</td>
                <td className="px-3 py-2">{canSend && t.can('crm.campaigns')
                  ? <ContactButton c={x} kind="campaign" campaignId={c.id} couponId={c.coupon_id} message={msg(x)} note={`Campanha "${c.name}"`} onLogged={reloadAll} />
                  : <span className="text-xs text-stone-500">—</span>}</td>
              </tr>))}
          </Table>
        )}
      </Card>
    </div>
  )
}
