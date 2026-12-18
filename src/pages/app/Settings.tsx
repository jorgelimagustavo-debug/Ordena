import { useEffect, useState } from 'react'
import { Printer, Route, Trash2 } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money, PAYMENT_METHODS, phoneMask } from '@/lib/format'
import { Button, Card, Checkbox, Field, Input, LoadError, PageHeader, PageSkeleton, Select, Textarea, useToast } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { uploadImage } from './Menu'
import { SEGMENTS, type Segment } from '@/lib/welcome'
import { OrderSoundCard } from '@/components/OrderSound'
import { LoyaltySettingsCard } from '@/pages/app/crm/Loyalty'
import { preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import { PAPERS, testPageHtml, type Paper, type PrintSettings } from '@/lib/ticket'
import { isValidBrWhatsapp, whatsappDigits, whatsappUrl, type WhatsappMode } from '@/lib/whatsapp'

interface S { tenant_id: string; description: string | null; logo_path: string | null; cover_path: string | null; primary_color: string
  address_line: string | null; neighborhood: string | null; city: string | null; state: string | null; zip: string | null
  accepts_delivery: boolean; accepts_pickup: boolean; min_order_value: number; default_delivery_fee: number; estimated_minutes: number
  is_open_override: boolean | null; opening_hours: Record<string, [string, string][]>; payment_methods: string[]; whatsapp_template: string | null; whatsapp_mode: WhatsappMode
  segment: Segment | null }
interface Zone { id?: string; name: string; fee: number; min_order_value: number; estimated_minutes: number | null; is_active: boolean }
const DAYS: [string, string][] = [['mon', 'Segunda'], ['tue', 'Terça'], ['wed', 'Quarta'], ['thu', 'Quinta'], ['fri', 'Sexta'], ['sat', 'Sábado'], ['sun', 'Domingo']]

export default function SettingsPage() {
  return <FeatureGate permission="settings.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const canEdit = t.hasPermission('settings.edit')
  const settings = useData<S>(() => supabase.from('tenant_settings').select('*').eq('tenant_id', tid).single(), [tid])
  const tenant = useData<{ name: string; whatsapp: string | null; email: string | null; phone: string | null }>(() =>
    supabase.from('tenants').select('name, whatsapp, email, phone').eq('id', tid).single(), [tid])
  const zones = useData<Zone[]>(() => supabase.from('delivery_zones').select('*').eq('tenant_id', tid).order('sort_order').order('name'), [tid])
  const [s, setS] = useState<S | null>(null)
  const [sending, setSending] = useState<'logo' | 'cover' | null>(null)
  const [info, setInfo] = useState({ name: '', whatsapp: '', email: '', phone: '' })
  const [zs, setZs] = useState<Zone[]>([])
  useEffect(() => { if (settings.data) setS(settings.data) }, [settings.data])
  useEffect(() => { if (tenant.data) setInfo({ name: tenant.data.name, whatsapp: tenant.data.whatsapp ?? '', email: tenant.data.email ?? '', phone: tenant.data.phone ?? '' }) }, [tenant.data])
  useEffect(() => { if (zones.data) setZs(zones.data) }, [zones.data])

  if (!s) return settings.error ? <LoadError message={settings.error} onRetry={settings.reload} /> : <PageSkeleton label="Carregando configurações…" rows={4} />
  async function save() {
    if (!s) return
    const wa = whatsappDigits(info.whatsapp)
    if (wa && !isValidBrWhatsapp(wa)) return toast('WhatsApp inválido: informe DDD + número, ex.: (11) 91234-5678', 'error')
    // Só os campos desta tela: mensagem de boas-vindas, progresso do assistente e publicação são salvos nas telas próprias.
    const { tenant_id: _ignored, welcome_message: _w, welcome_message_hash: _h, onboarding: _o, storefront_published: _p, ...rest } =
      s as S & { welcome_message?: unknown; welcome_message_hash?: unknown; onboarding?: unknown; storefront_published?: unknown }
    void _ignored; void _w; void _h; void _o; void _p
    const a = await run(() => supabase.from('tenant_settings').update(rest).eq('tenant_id', tid).select())
    const b = await run(() => supabase.from('tenants').update({ name: info.name, whatsapp: wa || null,
      email: info.email || null, phone: info.phone.replace(/\D/g, '') || null }).eq('id', tid).select())
    if (a && b) toast('Configurações salvas')
  }
  async function saveZones() {
    for (const z of zs) {
      const payload = { tenant_id: tid, name: z.name, fee: Number(z.fee), min_order_value: Number(z.min_order_value || 0), estimated_minutes: z.estimated_minutes || null, is_active: z.is_active }
      if (!z.name.trim()) continue
      await run(() => z.id ? supabase.from('delivery_zones').update(payload).eq('id', z.id).select() : supabase.from('delivery_zones').insert(payload).select())
    }
    toast('Regiões salvas'); zones.reload()
  }
  async function img(kind: 'logo' | 'cover', input: HTMLInputElement) {
    const f = input.files?.[0]
    if (!f) return
    setSending(kind)
    try {
      const p = await uploadImage(tid, f, kind)
      // atualização funcional: não apaga o que foi digitado enquanto a imagem era enviada
      setS((cur) => (cur ? { ...cur, [kind === 'logo' ? 'logo_path' : 'cover_path']: p } : cur))
    } catch (e) { toast((e as Error).message, 'error') }
    finally { setSending(null); input.value = '' }
  }
  const hours = s.opening_hours ?? {}

  return (
    <div className="space-y-5">
      <PageHeader title="Configurações" subtitle={`Loja pública: ${location.origin}/${t.tenant.slug}`} actions={canEdit && <Button onClick={save}>Salvar alterações</Button>} />
      <fieldset disabled={!canEdit} className="space-y-5">
        <Card title="Estabelecimento">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome"><Input value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></Field>
            <Field label="E-mail"><Input type="email" value={info.email} onChange={(e) => setInfo({ ...info, email: e.target.value })} /></Field>
            <Field label="Telefone"><Input value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} /></Field>
            <Field label="Tipo de estabelecimento">
              <Select value={s.segment ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, segment: (e.target.value || null) as Segment | null }))}>
                <option value="">Não informado</option>
                {SEGMENTS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </Select>
            </Field>
          </div>
          <div className="mt-3"><Field label="Descrição na loja"><Textarea value={s.description ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, description: e.target.value }))} /></Field></div>
        </Card>
        <Card title="WhatsApp">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="WhatsApp comercial" hint="DDD + número. Salvo só com dígitos e o código do Brasil (55)."
              error={info.whatsapp && !isValidBrWhatsapp(info.whatsapp) ? 'Número inválido' : undefined}>
              <Input inputMode="tel" autoComplete="off" placeholder="(11) 91234-5678" value={phoneMask(info.whatsapp.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''))}
                onChange={(e) => setInfo({ ...info, whatsapp: e.target.value })} />
            </Field>
            <Field label="Envio do pedido pelo cliente" hint="Após registrar o pedido, o cliente vê o botão para enviá-lo no WhatsApp da loja.">
              <Select value={s.whatsapp_mode === 'cloud_api' ? 'link' : s.whatsapp_mode} onChange={(e) => setS((cur) => cur && ({ ...cur, whatsapp_mode: e.target.value as WhatsappMode }))}>
                <option value="link">Ativo — link do WhatsApp (wa.me)</option>
                <option value="off">Desativado</option>
                <option value="cloud_api" disabled>API oficial do WhatsApp (em breve)</option>
              </Select>
            </Field>
          </div>
          {s.whatsapp_mode !== 'off' && !info.whatsapp.replace(/\D/g, '') && <p className="mt-2 text-xs text-warning-800">Sem número cadastrado o botão de WhatsApp não aparece para o cliente.</p>}
          {!t.hasFeature('whatsapp_orders') && <p className="mt-2 text-xs text-warning-800">Seu plano atual não inclui pedidos pelo WhatsApp: o botão não aparece na loja.</p>}
          {isValidBrWhatsapp(info.whatsapp) && <a className="mt-2 inline-block text-sm underline" target="_blank" rel="noopener noreferrer"
            href={whatsappUrl(info.whatsapp, 'Teste do ORDENA: este é o WhatsApp que recebe os pedidos.')}>Testar o link no WhatsApp</a>}
        </Card>
        <Card title="Identidade visual">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Cor principal"><Input type="color" value={s.primary_color} onChange={(e) => setS((cur) => cur && ({ ...cur, primary_color: e.target.value.toUpperCase() }))} className="h-10 p-1" /></Field>
            <Field label="Logo">{s.logo_path && <img src={publicAssetUrl(s.logo_path)!} alt="Logo atual" className="mb-2 size-16 rounded-control object-cover" />}
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={sending !== null} onChange={(e) => img('logo', e.currentTarget)} className="text-sm" />{sending === 'logo' && <span className="text-xs text-stone-500">Enviando…</span>}</Field>
            <Field label="Capa">{s.cover_path && <img src={publicAssetUrl(s.cover_path)!} alt="Capa atual" className="mb-2 h-16 w-full rounded-control object-cover" />}
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={sending !== null} onChange={(e) => img('cover', e.currentTarget)} className="text-sm" />{sending === 'cover' && <span className="text-xs text-stone-500">Enviando…</span>}</Field>
          </div>
        </Card>
        <Card title="Endereço">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2"><Field label="Endereço"><Input value={s.address_line ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, address_line: e.target.value }))} /></Field></div>
            <Field label="Bairro"><Input value={s.neighborhood ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, neighborhood: e.target.value }))} /></Field>
            <Field label="Cidade"><Input value={s.city ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, city: e.target.value }))} /></Field>
          </div>
        </Card>
        <Card title="Pedidos e entrega">
          <div className="flex flex-wrap gap-5">
            <Checkbox label="Faz entregas" checked={s.accepts_delivery} onChange={(v) => setS((cur) => cur && ({ ...cur, accepts_delivery: v }))} />
            <Checkbox label="Aceita retirada" checked={s.accepts_pickup} onChange={(v) => setS((cur) => cur && ({ ...cur, accepts_pickup: v }))} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Pedido mínimo (R$)"><Input type="number" step="0.01" value={s.min_order_value} onChange={(e) => setS((cur) => cur && ({ ...cur, min_order_value: Number(e.target.value) }))} /></Field>
            <Field label="Taxa de entrega padrão (R$)" hint="Usada quando não há regiões cadastradas"><Input type="number" step="0.01" value={s.default_delivery_fee} onChange={(e) => setS((cur) => cur && ({ ...cur, default_delivery_fee: Number(e.target.value) }))} /></Field>
            <Field label="Tempo estimado (min)"><Input type="number" value={s.estimated_minutes} onChange={(e) => setS((cur) => cur && ({ ...cur, estimated_minutes: Number(e.target.value) }))} /></Field>
          </div>
          <fieldset className="mt-3"><legend className="text-sm font-medium text-stone-700">Formas de pagamento aceitas</legend>
            <div className="mt-1 flex flex-wrap gap-4">{Object.entries(PAYMENT_METHODS).map(([k, v]) => (
              <Checkbox key={k} label={v} checked={s.payment_methods.includes(k)} onChange={(c) => setS((cur) => cur && ({ ...cur, payment_methods: c ? [...s.payment_methods, k] : s.payment_methods.filter((x) => x !== k) }))} />))}</div></fieldset>
        </Card>
        <Card title="Horário de funcionamento">
          <Field label="Status da loja"><Select value={s.is_open_override === null ? 'auto' : s.is_open_override ? 'open' : 'closed'}
            onChange={(e) => setS((cur) => cur && ({ ...cur, is_open_override: e.target.value === 'auto' ? null : e.target.value === 'open' }))}>
            <option value="auto">Seguir horários abaixo</option><option value="open">Forçar aberta</option><option value="closed">Forçar fechada</option></Select></Field>
          <div className="mt-3 space-y-2">{DAYS.map(([k, label]) => {
            const r = hours[k]?.[0]
            return <div key={k} className="grid grid-cols-[64px_auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-sm sm:grid-cols-[90px_auto_minmax(0,1fr)_minmax(0,1fr)]">
              <span>{label}</span>
              <input type="checkbox" aria-label={`Abre ${label}`} className="size-5 accent-stone-900" checked={!!r} onChange={(e) => setS((cur) => cur && ({ ...cur, opening_hours: { ...hours, [k]: e.target.checked ? [['18:00', '23:00']] : [] } }))} />
              <Input type="time" className="min-w-0 px-2" aria-label={`Abertura ${label}`} disabled={!r} value={r?.[0] ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, opening_hours: { ...hours, [k]: [[e.target.value, r?.[1] ?? '23:00']] } }))} />
              <Input type="time" className="min-w-0 px-2" aria-label={`Fechamento ${label}`} disabled={!r} value={r?.[1] ?? ''} onChange={(e) => setS((cur) => cur && ({ ...cur, opening_hours: { ...hours, [k]: [[r?.[0] ?? '18:00', e.target.value]] } }))} />
            </div>
          })}</div>
          <p className="mt-2 text-xs text-stone-500">Sem nenhum dia marcado, a loja é considerada sempre aberta. Horários que passam da meia-noite são aceitos.</p>
        </Card>
        <Card title="Regiões e taxas de entrega" actions={canEdit && <><Button variant="ghost" onClick={() => setZs([...zs, { name: '', fee: 0, min_order_value: 0, estimated_minutes: null, is_active: true }])}>Adicionar</Button><Button variant="secondary" onClick={saveZones}>Salvar regiões</Button></>}>
          {zs.length === 0 ? <p className="text-sm text-stone-500">Sem regiões: a taxa padrão é usada.</p> : (
            <div className="space-y-2">{zs.map((z, i) => (
              <div key={z.id ?? i} className="grid grid-cols-[1fr_100px_110px_auto_auto] items-end gap-2">
                <Field label="Bairro/região"><Input value={z.name} onChange={(e) => setZs(zs.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></Field>
                <Field label="Taxa"><Input type="number" step="0.01" value={z.fee} onChange={(e) => setZs(zs.map((x, j) => j === i ? { ...x, fee: Number(e.target.value) } : x))} /></Field>
                <Field label="Mínimo"><Input type="number" step="0.01" value={z.min_order_value} onChange={(e) => setZs(zs.map((x, j) => j === i ? { ...x, min_order_value: Number(e.target.value) } : x))} /></Field>
                <Checkbox label="Ativa" checked={z.is_active} onChange={(v) => setZs(zs.map((x, j) => j === i ? { ...x, is_active: v } : x))} />
                <Button variant="ghost" aria-label="Remover região" onClick={async () => { if (z.id) await run(() => supabase.from('delivery_zones').delete().eq('id', z.id!)); setZs(zs.filter((_, j) => j !== i)) }}><Trash2 className="size-4" /></Button>
              </div>))}
              <p className="text-xs text-stone-500">Exemplo: {zs[0]?.name || 'Centro'} — {money(zs[0]?.fee ?? 0)}</p>
            </div>
          )}
        </Card>
        <PrintCard tenantId={tid} storeName={t.tenant.name} canEdit={canEdit} />
        {t.hasFeature('delivery_management') && <DispatchCard tenantId={tid} canEdit={canEdit} />}
      </fieldset>
      {/* preferência deste aparelho: fora do bloqueio de edição da loja (não grava nada no banco) */}
      <div className="mt-5"><OrderSoundCard /></div>
      <div className="mt-5"><LoyaltySettingsCard /></div>
    </div>
  )
}

/** Impressão da comanda: vale para todas as lojas, em qualquer plano. Preferência salva por loja (RLS). */
function PrintCard({ tenantId, storeName, canEdit }: { tenantId: string; storeName: string; canEdit: boolean }) {
  const toast = useToast()
  const p = usePrintSettings(tenantId)
  const [form, setForm] = useState<PrintSettings | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!p.loading) setForm((cur) => cur ?? p.settings) }, [p.loading, p.settings])
  if (!form) return null
  const dirty = form.auto_print_on_confirm !== p.settings.auto_print_on_confirm || form.paper !== p.settings.paper || form.copies !== p.settings.copies
  async function save() {
    if (!form) return
    setBusy(true)
    const r = await p.save(form)
    setBusy(false)
    toast(r.error ? 'Não foi possível salvar a impressão.' : 'Preferências de impressão salvas', r.error ? 'error' : undefined)
  }
  return (
    <Card title={<span className="flex items-center gap-2"><Printer className="size-4" aria-hidden />Impressão de pedidos</span>}
      actions={canEdit && <Button variant="secondary" loading={busy} disabled={!dirty} onClick={save}>Salvar impressão</Button>}>
      <div className="space-y-3">
        <Checkbox label="Imprimir a comanda automaticamente ao confirmar o pedido" checked={form.auto_print_on_confirm}
          onChange={(v) => setForm({ ...form, auto_print_on_confirm: v })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Papel da impressora"><Select value={form.paper} onChange={(e) => setForm({ ...form, paper: e.target.value as Paper })}>
            {PAPERS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select></Field>
          <Field label="Vias por pedido"><Select value={form.copies} onChange={(e) => setForm({ ...form, copies: Number(e.target.value) })}>
            {[1, 2, 3].map((n) => <option key={n} value={n}>{n === 1 ? '1 via' : `${n} vias`}</option>)}</Select></Field>
        </div>
        <p className="text-xs text-stone-500">A comanda abre a janela de impressão do navegador: escolha a impressora térmica uma vez e marque-a como padrão.
          Em qualquer pedido também há o botão Imprimir / Reimprimir.</p>
        <Button type="button" variant="ghost" className="-ml-2"
          onClick={() => printHtml(testPageHtml(storeName, form.paper), { kind: 'test', paper: form.paper, copies: 1 }, preparePrintFrame())}>
          <Printer className="size-4" aria-hidden />Imprimir página de teste</Button>
      </div>
    </Card>
  )
}

/** Capacidade das saídas em lote (0037): máximo de paradas e se a próxima saída pode ser montada com outra na rua.
 *  Padrão igual às regras de antes (20 paradas; pode montar a próxima). Gravado só por quem tem settings.edit (RPC). */
function DispatchCard({ tenantId, canEdit }: { tenantId: string; canEdit: boolean }) {
  const run = useAction()
  const cur = useData<{ max_stops: number; allow_next_while_out: boolean }>(() => supabase.rpc('get_dispatch_settings', { p_tenant: tenantId }), [tenantId])
  const [form, setForm] = useState<{ max_stops: string; allow_next_while_out: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (cur.data) setForm({ max_stops: String(cur.data.max_stops), allow_next_while_out: cur.data.allow_next_while_out }) }, [cur.data])
  if (cur.error) return <LoadError message={cur.error} onRetry={cur.reload} />
  if (!form || !cur.data) return null
  const n = Number(form.max_stops)
  const valid = Number.isInteger(n) && n >= 1 && n <= 50
  const dirty = n !== cur.data.max_stops || form.allow_next_while_out !== cur.data.allow_next_while_out
  async function save() {
    if (!form || !valid) return
    setBusy(true)
    const r = await run(() => supabase.rpc('set_dispatch_settings', { p_tenant: tenantId, p_max_stops: n, p_allow_next_while_out: form.allow_next_while_out }),
      'Capacidade das saídas salva')
    setBusy(false)
    if (r) cur.setData(r as { max_stops: number; allow_next_while_out: boolean })
  }
  return (
    <Card title={<span className="flex items-center gap-2"><Route className="size-4" aria-hidden />Saídas em lote (Central de Despacho)</span>}
      actions={canEdit && <Button variant="secondary" loading={busy} disabled={!dirty || !valid} onClick={save}>Salvar capacidade</Button>}>
      <div className="space-y-3">
        <Field label="Máximo de paradas por saída" hint="De 1 a 50. Padrão: 20." error={valid ? undefined : 'Informe um número inteiro de 1 a 50.'}>
          <Input type="number" inputMode="numeric" min={1} max={50} step={1} className="w-32" value={form.max_stops}
            aria-invalid={!valid} onChange={(e) => setForm({ ...form, max_stops: e.target.value })} />
        </Field>
        <Checkbox label="Permitir montar a próxima saída de um entregador enquanto outra está na rua" checked={form.allow_next_while_out}
          onChange={(v) => setForm({ ...form, allow_next_while_out: v })} />
        <p className="text-xs text-stone-500">A próxima saída só é despachada quando a da rua terminar, em qualquer caso. Saídas já montadas não mudam.</p>
      </div>
    </Card>
  )
}
