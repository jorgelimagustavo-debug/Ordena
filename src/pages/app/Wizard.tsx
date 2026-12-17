// Assistente de criação de loja, etapas 2 a 6 (a etapa 1, em /onboarding, cria a loja em preparação).
// Cada etapa salva direto em tenant_settings (RLS settings.edit) junto com o progresso; tudo continua
// editável em Configurações. A publicação é feita pelo servidor (publish_storefront), que confere as pendências.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle, Check, CheckCircle2, ExternalLink, ImagePlus, Store } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { PAYMENT_METHODS } from '@/lib/format'
import { errorMessage } from '@/lib/errors'
import { Button, Card, Checkbox, cn, Field, FieldControl, Input, Spinner, Textarea, useToast } from '@/components/ui'
import { FeatureGate } from '@/components/gates'
import { uploadImage } from './Menu'
import { notify } from '@/lib/notify'
import {
  completeStep, currentStep, goToStep, missingLabel, recommendations, TOTAL_STEPS, WIZARD_STEPS,
  type Onboarding, type StepKey,
} from '@/lib/wizard'

interface S {
  tenant_id: string; description: string | null; logo_path: string | null; cover_path: string | null; primary_color: string
  address_line: string | null; neighborhood: string | null; city: string | null; state: string | null
  accepts_delivery: boolean; accepts_pickup: boolean; min_order_value: number; default_delivery_fee: number; estimated_minutes: number
  opening_hours: Record<string, [string, string][]>; payment_methods: string[]; onboarding: Onboarding; storefront_published: boolean
}
interface Readiness { published: boolean; missing: string[] }
const DAYS: [string, string][] = [['mon', 'Segunda'], ['tue', 'Terça'], ['wed', 'Quarta'], ['thu', 'Quinta'], ['fri', 'Sexta'], ['sat', 'Sábado'], ['sun', 'Domingo']]
const FIELDS: Record<number, (keyof S)[]> = {
  2: ['primary_color', 'logo_path', 'cover_path', 'description'],
  3: ['address_line', 'neighborhood', 'city', 'state', 'opening_hours'],
  4: ['accepts_delivery', 'accepts_pickup', 'default_delivery_fee', 'min_order_value', 'estimated_minutes', 'payment_methods'],
}

export default function Wizard() {
  return <FeatureGate permission="settings.edit"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const nav = useNavigate()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const slug = t.tenant.slug
  const settings = useData<S>(() => supabase.from('tenant_settings').select('*').eq('tenant_id', tid).single(), [tid])
  const menu = useData<{ products: number; combos: number }>(async () => {
    const [p, c] = await Promise.all([
      supabase.from('products').select('id', { count: 'exact', head: true }).eq('tenant_id', tid).eq('is_active', true),
      supabase.from('combos').select('id', { count: 'exact', head: true }).eq('tenant_id', tid).eq('is_active', true),
    ])
    return { data: { products: p.count ?? 0, combos: c.count ?? 0 }, error: p.error ?? c.error }
  }, [tid])
  const zones = useData<number>(async () => {
    const r = await supabase.from('delivery_zones').select('id', { count: 'exact', head: true }).eq('tenant_id', tid).eq('is_active', true)
    return { data: r.count ?? 0, error: r.error }
  }, [tid])
  const [s, setS] = useState<S | null>(null)
  const [step, setStep] = useState(2)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState<'logo' | 'cover' | null>(null)
  const [ready, setReady] = useState<Readiness | null>(null)
  const [justPublished, setJustPublished] = useState(false)
  useEffect(() => {
    if (settings.data && !s) { setS(settings.data); setStep(settings.data.storefront_published ? TOTAL_STEPS : currentStep(settings.data.onboarding)) }
  }, [settings.data, s])

  const loadReadiness = useMemo(() => async () => {
    const { data, error } = await supabase.rpc('storefront_readiness', { p_tenant: tid })
    if (!error) setReady(data as Readiness)
  }, [tid])
  useEffect(() => { if (step === TOTAL_STEPS) { void loadReadiness(); menu.reload(); zones.reload() } }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) return <Spinner />
  const meta = WIZARD_STEPS[step - 1]
  const publicUrl = `${location.origin}/${slug}`

  async function persist(patch: Partial<S>, onboarding: Onboarding) {
    setSaving(true)
    const { error } = await supabase.from('tenant_settings').update({ ...patch, onboarding }).eq('tenant_id', tid).select('tenant_id').single()
    setSaving(false)
    if (error) { toast(errorMessage(error), 'error'); return false }
    setS((cur) => cur && ({ ...cur, ...patch, onboarding }))
    return true
  }
  function pick(n: number): Partial<S> {
    const out: Partial<S> = {}
    for (const k of FIELDS[n] ?? []) (out as Record<string, unknown>)[k] = s![k]
    return out
  }
  async function next() {
    if (step === 4 && !s!.accepts_delivery && !s!.accepts_pickup) return toast('Marque entrega, retirada ou as duas.', 'error')
    if (step === 4 && s!.payment_methods.length === 0) return toast('Marque ao menos uma forma de pagamento.', 'error')
    const ok = await persist(pick(step), completeStep(s!.onboarding, meta.key as StepKey))
    if (ok) setStep(Math.min(TOTAL_STEPS, step + 1))
  }
  async function jump(n: number) {
    if (n === step) return
    const ok = await persist({}, goToStep(s!.onboarding, n))
    if (ok) setStep(Math.min(TOTAL_STEPS, Math.max(2, n)))
  }
  async function img(kind: 'logo' | 'cover', input: HTMLInputElement) {
    const f = input.files?.[0]
    if (!f) return
    setSending(kind)
    try {
      const p = await uploadImage(tid, f, kind)
      setS((cur) => (cur ? { ...cur, [kind === 'logo' ? 'logo_path' : 'cover_path']: p } : cur))
    } catch (e) { toast((e as Error).message, 'error') }
    finally { setSending(null); input.value = '' }
  }
  async function publish() {
    setSaving(true)
    const { error } = await supabase.rpc('publish_storefront', { p_tenant: tid })
    setSaving(false)
    if (error) { toast(errorMessage(error), 'error'); void loadReadiness(); return }
    setS((cur) => cur && ({ ...cur, storefront_published: true }))
    setJustPublished(true)
    void loadReadiness()
  }

  const set = <K extends keyof S>(k: K, v: S[K]) => setS((cur) => cur && ({ ...cur, [k]: v }))
  const hours = s.opening_hours ?? {}
  const done = new Set(s.onboarding?.done ?? [])

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <p className="text-sm font-medium text-stone-500">Etapa {step} de {TOTAL_STEPS}</p>
        <h1 className="mt-1 text-2xl font-semibold text-ink">{meta.title}</h1>
        <p className="text-sm text-stone-600">{meta.hint}</p>
        <div className="mt-4 grid grid-cols-6 gap-1.5" aria-hidden>
          {WIZARD_STEPS.map((x) => <div key={x.n} className={cn('h-1.5 rounded-full', x.n <= step ? 'bg-ink' : 'bg-stone-200')} />)}
        </div>
        <nav aria-label="Etapas" className="mt-3 flex flex-wrap gap-1.5">
          {WIZARD_STEPS.map((x) => (
            <button key={x.n} type="button" disabled={x.n === 1 || saving} onClick={() => jump(x.n)} aria-current={x.n === step ? 'step' : undefined}
              className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs',
                x.n === step ? 'border-stone-900 bg-ink text-white' : 'border-line bg-white text-stone-600 disabled:opacity-60')}>
              {(x.n === 1 || done.has(x.key)) && <Check className="size-3" aria-label="concluída" />}{x.n}. {x.title}
            </button>
          ))}
        </nav>
      </div>

      {!s.storefront_published && (
        <p className="flex items-start gap-2 rounded-card bg-warning-50 px-4 py-3 text-sm text-warning-900">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          Sua loja está em preparação: os clientes ainda não veem o cardápio nem fazem pedidos. Você pode sair e continuar depois de onde parou.
        </p>
      )}

      {step === 2 && (
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Logo" hint="Quadrado, PNG ou JPG até 5 MB">
              <div className="flex items-center gap-3">
                {s.logo_path ? <img src={publicAssetUrl(s.logo_path)!} alt="Logo atual" className="size-16 rounded-card object-cover" />
                  : <div className="flex size-16 items-center justify-center rounded-card bg-stone-100 text-stone-400"><ImagePlus className="size-6" /></div>}
                <FieldControl><input type="file" aria-label="Enviar logo" accept="image/png,image/jpeg,image/webp" disabled={sending !== null} onChange={(e) => img('logo', e.currentTarget)} className="text-sm" /></FieldControl>
              </div>
              {sending === 'logo' && <span className="text-xs text-stone-500">Enviando…</span>}
            </Field>
            <Field label="Foto de capa" hint="Horizontal, aparece no topo da loja">
              {s.cover_path && <img src={publicAssetUrl(s.cover_path)!} alt="Capa atual" className="mb-2 h-20 w-full rounded-card object-cover" />}
              <FieldControl><input type="file" aria-label="Enviar capa" accept="image/png,image/jpeg,image/webp" disabled={sending !== null} onChange={(e) => img('cover', e.currentTarget)} className="text-sm" /></FieldControl>
              {sending === 'cover' && <span className="text-xs text-stone-500">Enviando…</span>}
            </Field>
            <Field label="Cor principal"><Input type="color" value={s.primary_color} onChange={(e) => set('primary_color', e.target.value.toUpperCase())} className="h-10 w-24 p-1" /></Field>
          </div>
          <div className="mt-4"><Field label="Descrição curta" hint="Aparece no topo da loja e na prévia do link no WhatsApp">
            <Textarea maxLength={300} value={s.description ?? ''} onChange={(e) => set('description', e.target.value)} placeholder="Ex.: Pizzas artesanais em forno a lenha desde 2010." />
          </Field></div>
        </Card>
      )}

      {step === 3 && (
        <Card>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2"><Field label="Endereço"><Input value={s.address_line ?? ''} onChange={(e) => set('address_line', e.target.value)} placeholder="Rua, número" /></Field></div>
            <Field label="Bairro"><Input value={s.neighborhood ?? ''} onChange={(e) => set('neighborhood', e.target.value)} /></Field>
            <Field label="Cidade"><Input value={s.city ?? ''} onChange={(e) => set('city', e.target.value)} /></Field>
          </div>
          <h3 className="mt-5 text-sm font-medium text-stone-700">Dias e horários de funcionamento</h3>
          <div className="mt-2 space-y-2">{DAYS.map(([k, label]) => {
            const r = hours[k]?.[0]
            return <div key={k} className="grid grid-cols-[64px_auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-sm sm:grid-cols-[90px_auto_minmax(0,1fr)_minmax(0,1fr)]">
              <span>{label}</span>
              <input type="checkbox" aria-label={`Abre ${label}`} className="size-5 accent-stone-900" checked={!!r} onChange={(e) => set('opening_hours', { ...hours, [k]: e.target.checked ? [['18:00', '23:00']] : [] })} />
              <Input type="time" className="min-w-0 px-2" aria-label={`Abertura ${label}`} disabled={!r} value={r?.[0] ?? ''} onChange={(e) => set('opening_hours', { ...hours, [k]: [[e.target.value, r?.[1] ?? '23:00']] })} />
              <Input type="time" className="min-w-0 px-2" aria-label={`Fechamento ${label}`} disabled={!r} value={r?.[1] ?? ''} onChange={(e) => set('opening_hours', { ...hours, [k]: [[r?.[0] ?? '18:00', e.target.value]] })} />
            </div>
          })}</div>
          <p className="mt-2 text-xs text-stone-500">Dias sem marcação ficam fechados. Sem nenhum dia marcado, a loja é considerada sempre aberta. Horários que passam da meia-noite são aceitos.</p>
        </Card>
      )}

      {step === 4 && (
        <Card>
          <div className="flex flex-wrap gap-5">
            <Checkbox label="Faço entregas" checked={s.accepts_delivery} onChange={(v) => set('accepts_delivery', v)} />
            <Checkbox label="Aceito retirada no local" checked={s.accepts_pickup} onChange={(v) => set('accepts_pickup', v)} />
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {s.accepts_delivery && <Field label="Taxa de entrega (R$)" hint="Valor único. Taxas por bairro: em Configurações">
              <Input type="number" min={0} step="0.01" value={s.default_delivery_fee} onChange={(e) => set('default_delivery_fee', Number(e.target.value))} /></Field>}
            <Field label="Pedido mínimo (R$)" hint="0 = sem mínimo"><Input type="number" min={0} step="0.01" value={s.min_order_value} onChange={(e) => set('min_order_value', Number(e.target.value))} /></Field>
            <Field label="Tempo estimado (min)"><Input type="number" min={5} value={s.estimated_minutes} onChange={(e) => set('estimated_minutes', Number(e.target.value))} /></Field>
          </div>
          <fieldset className="mt-4"><legend className="text-sm font-medium text-stone-700">Formas de pagamento aceitas</legend>
            <div className="mt-1 flex flex-wrap gap-4">{Object.entries(PAYMENT_METHODS).map(([k, v]) => (
              <Checkbox key={k} label={v} checked={s.payment_methods.includes(k)}
                onChange={(c) => set('payment_methods', c ? [...s.payment_methods, k] : s.payment_methods.filter((x) => x !== k))} />))}</div></fieldset>
          <p className="mt-3 text-xs text-stone-500">O pagamento é combinado na entrega ou retirada; o ORDENA não cobra o cliente.</p>
        </Card>
      )}

      {step === 5 && (
        <Card>
          {menu.data ? (
            <p className="text-sm text-stone-700">
              {menu.data.products + menu.data.combos === 0 ? 'Você ainda não tem produtos ativos.'
                : `Você tem ${menu.data.products} ${menu.data.products === 1 ? 'produto ativo' : 'produtos ativos'}${menu.data.combos ? ` e ${menu.data.combos} ${menu.data.combos === 1 ? 'combo' : 'combos'}` : ''}.`}
            </p>
          ) : <Spinner />}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/app/${slug}/cardapio`} className="inline-flex items-center rounded-control bg-ink px-4 py-2 text-sm font-medium text-white">Cadastrar produtos</Link>
            <Link to={`/app/${slug}/cardapio/importar`} className="inline-flex items-center rounded-control border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-800">Importar cardápio (planilha, PDF ou foto)</Link>
            <Button variant="secondary" onClick={() => menu.reload()}>Atualizar contagem</Button>
          </div>
          <p className="mt-3 text-xs text-stone-500">
            Cadastre categorias, produtos, tamanhos e adicionais na tela Cardápio e volte aqui pelo menu "Configurar loja".
            Já tem o cardápio numa planilha, PDF ou foto? Importe e revise antes de gravar (PDF e foto são lidos por IA).
          </p>
        </Card>
      )}

      {step === 6 && (
        <Review s={s} ready={ready} menu={menu.data} zones={zones.data ?? 0} slug={slug} publicUrl={publicUrl}
          justPublished={justPublished} saving={saving} onPublish={publish} onGo={jump}
          onCopy={() => notify.copy(publicUrl, { kind: 'store_link', success: 'Link copiado', failure: 'Não foi possível copiar. Selecione o link e copie manualmente.' })} />
      )}

      {step < TOTAL_STEPS && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" disabled={saving || step <= 2} onClick={() => jump(step - 1)}>Voltar</Button>
          <div className="flex gap-2">
            {step !== 4 && <Button variant="secondary" disabled={saving} onClick={() => jump(step + 1)}>Pular por enquanto</Button>}
            <Button loading={saving} disabled={sending !== null} onClick={next}>{step === 5 ? 'Continuar para a revisão' : 'Salvar e continuar'}</Button>
          </div>
        </div>
      )}
      {step === TOTAL_STEPS && !s.storefront_published && (
        <div><Button variant="ghost" disabled={saving} onClick={() => jump(5)}>Voltar</Button></div>
      )}
      {s.storefront_published && !justPublished && <p className="text-center text-sm"><button type="button" className="underline" onClick={() => nav(`/app/${slug}`)}>Ir para o início</button></p>}
    </div>
  )
}

function Review({ s, ready, menu, zones, slug, publicUrl, justPublished, saving, onPublish, onGo, onCopy }: {
  s: S; ready: Readiness | null; menu: { products: number; combos: number } | null; zones: number; slug: string; publicUrl: string
  justPublished: boolean; saving: boolean; onPublish: () => void; onGo: (n: number) => void; onCopy: () => void
}) {
  const recs = recommendations(s, zones)
  if (s.storefront_published) return (
    <Card>
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success-600" />
        <div>
          <p className="text-lg font-semibold text-ink">{justPublished ? 'Sua loja está no ar!' : 'Sua loja está publicada'}</p>
          <p className="mt-1 text-sm text-stone-600">Os clientes já podem ver o cardápio e fazer pedidos em:</p>
          <p className="mt-2 break-all font-medium text-ink">{publicUrl}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={`/${slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-control bg-ink px-4 py-2 text-sm font-medium text-white"><ExternalLink className="size-4" />Abrir a loja</a>
            <Button variant="secondary" onClick={onCopy}>Copiar link</Button>
            <Link to={`/app/${slug}/divulgacao`} className="inline-flex items-center rounded-control border border-stone-300 px-4 py-2 text-sm">Mensagem de boas-vindas</Link>
          </div>
          {recs.length > 0 && <Recs recs={recs} onGo={onGo} />}
        </div>
      </div>
    </Card>
  )
  const missing = ready?.missing ?? null
  return (
    <div className="space-y-4">
      <Card title="Para publicar">
        {missing === null ? <Spinner /> : missing.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-success-700"><Check className="size-4" />Tudo pronto para publicar.</p>
        ) : (
          <ul className="space-y-2">{missing.map((m) => {
            const x = missingLabel(m)
            return <li key={m} className="flex items-start justify-between gap-3 text-sm">
              <span className="flex items-start gap-2 text-danger-700"><AlertCircle className="mt-0.5 size-4 shrink-0" />{x.label}</span>
              <button type="button" className="shrink-0 underline" onClick={() => onGo(x.step)}>Resolver</button>
            </li>
          })}</ul>
        )}
      </Card>
      <Card title="Resumo">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-stone-500">Atendimento</dt><dd>{[s.accepts_delivery && 'Entrega', s.accepts_pickup && 'Retirada'].filter(Boolean).join(' e ') || '—'}</dd></div>
          <div><dt className="text-stone-500">Pagamento</dt><dd>{s.payment_methods.map((k) => PAYMENT_METHODS[k as keyof typeof PAYMENT_METHODS] ?? k).join(', ') || '—'}</dd></div>
          <div><dt className="text-stone-500">Cardápio</dt><dd>{menu ? `${menu.products} produtos ativos${menu.combos ? `, ${menu.combos} combos` : ''}` : '…'}</dd></div>
          <div><dt className="text-stone-500">Endereço da loja</dt><dd className="break-all">{publicUrl}</dd></div>
        </dl>
        {recs.length > 0 && <Recs recs={recs} onGo={onGo} />}
      </Card>
      <div className="flex flex-wrap items-center gap-2">
        <a href={`/${slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-control border border-stone-300 px-4 py-2 text-sm"><Store className="size-4" />Ver prévia da loja</a>
        <Button loading={saving} disabled={!missing || missing.length > 0} onClick={onPublish}>Publicar loja</Button>
      </div>
      <p className="text-xs text-stone-500">Ao publicar, o cardápio fica visível para todos e a loja passa a receber pedidos. O período de teste do plano já está contando desde o cadastro.</p>
    </div>
  )
}

function Recs({ recs, onGo }: { recs: { label: string; step: number }[]; onGo: (n: number) => void }) {
  return (
    <div className="mt-4">
      <p className="text-sm font-medium text-stone-700">Recomendado (não impede publicar)</p>
      <ul className="mt-1 space-y-1">{recs.map((r) => (
        <li key={r.label} className="flex items-center justify-between gap-3 text-sm text-stone-600">
          <span>• {r.label}</span>
          {r.step !== 4 || !r.label.startsWith('Opcional') ? <button type="button" className="shrink-0 underline" onClick={() => onGo(r.step)}>Ir</button> : null}
        </li>))}</ul>
    </div>
  )
}
