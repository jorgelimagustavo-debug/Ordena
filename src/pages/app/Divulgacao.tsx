import { useMemo, useState, type ReactNode } from 'react'
import { Copy, ExternalLink, MessageCircle, Pencil, RotateCcw, Store } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { buildWelcomeMessage, welcomeSourceHash, WELCOME_MAX, type OpeningHours, type Segment, type WelcomeSource } from '@/lib/welcome'
import { Badge, Button, Card, confirmAction, LoadError, PageHeader, PageSkeleton, Textarea, useToast } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Row {
  segment: Segment | null; opening_hours: OpeningHours | null; accepts_delivery: boolean; accepts_pickup: boolean
  address_line: string | null; neighborhood: string | null; city: string | null
  welcome_message: string | null; welcome_message_hash: string | null
}

export default function Divulgacao() {
  return <FeatureGate permission="settings.view"><Inner /></FeatureGate>
}

/** Copia para a área de transferência; em navegadores sem a API, usa a seleção de texto. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* segue para o modo antigo */ }
  const el = document.createElement('textarea')
  el.value = text; el.setAttribute('readonly', ''); el.style.position = 'fixed'; el.style.opacity = '0'
  document.body.appendChild(el); el.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  document.body.removeChild(el)
  return ok
}

/** Prévia com *negrito* e _itálico_ do WhatsApp, sem HTML (texto do lojista nunca vira marcação). */
function WaPreview({ text }: { text: string }) {
  const parts: ReactNode[] = []
  text.split('\n').forEach((line, li) => {
    if (li) parts.push(<br key={`br${li}`} />)
    const re = /\*([^*\n]+)\*|_([^_\n]+)_/g
    let last = 0; let m: RegExpExecArray | null
    while ((m = re.exec(line))) {
      if (m.index > last) parts.push(line.slice(last, m.index))
      parts.push(m[1] !== undefined ? <strong key={`${li}-${m.index}`}>{m[1]}</strong> : <em key={`${li}-${m.index}`}>{m[2]}</em>)
      last = m.index + m[0].length
    }
    if (last < line.length) parts.push(line.slice(last))
  })
  return (
    <div className="rounded-card bg-[#e7f6e5] p-3">
      <div className="max-w-md rounded-control rounded-tl-none bg-white p-3 text-sm leading-relaxed text-stone-800 shadow-sm [overflow-wrap:anywhere]">{parts}</div>
    </div>
  )
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const canEdit = t.hasPermission('settings.edit')
  const link = `${location.origin}/${t.tenant.slug}`
  const settings = useData<Row>(() => supabase.from('tenant_settings')
    .select('segment, opening_hours, accepts_delivery, accepts_pickup, address_line, neighborhood, city, welcome_message, welcome_message_hash')
    .eq('tenant_id', tid).single(), [tid])
  const tenant = useData<{ name: string }>(() => supabase.from('tenants').select('name').eq('id', tid).single(), [tid])
  const zones = useData<{ name: string }[]>(() => supabase.from('delivery_zones').select('name').eq('tenant_id', tid).eq('is_active', true).order('sort_order').order('name'), [tid])
  const [editing, setEditing] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const source = useMemo<WelcomeSource | null>(() => {
    const s = settings.data
    if (!s || !tenant.data) return null
    return {
      name: tenant.data.name, link, segment: s.segment, opening_hours: s.opening_hours,
      accepts_delivery: s.accepts_delivery, accepts_pickup: s.accepts_pickup, zones: (zones.data ?? []).map((z) => z.name),
      pickup_address: [s.address_line, s.neighborhood, s.city].filter(Boolean).join(', ') || null,
    }
  }, [settings.data, tenant.data, zones.data, link])

  const loadError = settings.error ?? tenant.error ?? zones.error
  if (loadError) return <p role="alert" className="p-6 text-sm text-danger-600">{loadError}</p>
  if ((settings.error && !settings.data) || (tenant.error && !tenant.data)) return <LoadError message={settings.error ?? tenant.error} onRetry={() => { settings.reload(); tenant.reload(); zones.reload() }} />
  if (!source || !settings.data || zones.loading) return <PageSkeleton label="Carregando divulgação…" rows={3} />
  const generated = buildWelcomeMessage(source)
  const hash = welcomeSourceHash(source)
  const custom = settings.data.welcome_message
  const current = custom ?? generated
  const outdated = custom !== null && settings.data.welcome_message_hash !== hash

  async function save(message: string | null, h: string | null) {
    setSaving(true)
    const ok = await run(() => supabase.from('tenant_settings').update({ welcome_message: message, welcome_message_hash: h }).eq('tenant_id', tid).select())
    setSaving(false)
    if (ok) { settings.reload(); return true }
    return false
  }
  async function saveEdit() {
    const text = (editing ?? '').replace(/\r\n/g, '\n').trim()
    if (!text) return toast('A mensagem não pode ficar vazia. Use "Restaurar padrão" para voltar ao modelo.', 'error')
    if (text.length > WELCOME_MAX) return toast(`A mensagem pode ter até ${WELCOME_MAX} caracteres.`, 'error')
    // igual ao modelo gerado: volta a ser automática (acompanha mudanças nos dados da loja)
    if (await save(text === generated ? null : text, text === generated ? null : hash)) { setEditing(null); toast('Mensagem salva') }
  }
  async function copy(text: string, what: string) {
    if (await copyText(text)) toast(`${what} copiado`)
    else toast('Não foi possível copiar. Selecione o texto e copie manualmente.', 'error')
  }

  return (
    <div className="space-y-5">
      <PageHeader title="WhatsApp e divulgação" subtitle="Link da sua loja e mensagem de boas-vindas para enviar aos clientes." />

      <Card title={<span className="flex items-center gap-2"><Store className="size-4" />Sua loja pública</span>}>
        <div className="flex flex-wrap items-center gap-2">
          <code className="w-full break-all rounded-control bg-stone-100 px-3 py-2 text-sm sm:w-auto sm:min-w-0 sm:flex-1">{link}</code>
          <Button variant="secondary" onClick={() => copy(link, 'Link')}><Copy className="size-4" />Copiar link</Button>
          <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2 text-sm text-stone-700 underline">
            Abrir <ExternalLink className="size-3.5" />
          </a>
        </div>
      </Card>

      <Card title={<span className="flex items-center gap-2"><MessageCircle className="size-4" />Mensagem de boas-vindas</span>}
        actions={custom !== null ? <Badge tone="green">Personalizada</Badge> : <Badge tone="blue">Automática</Badge>}>
        <p className="mb-3 text-sm text-stone-600">
          {custom === null
            ? 'Gerada com o nome, link, horários, dias de fechamento, entrega e retirada da sua loja. Atualiza sozinha quando você muda esses dados.'
            : 'Você editou esta mensagem. Ela não muda sozinha quando os dados da loja mudam.'}
        </p>

        {outdated && editing === null && (
          <div role="status" className="mb-3 rounded-control border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">
            Os dados da loja (horários, entrega, retirada ou link) mudaram depois da sua edição.
            {canEdit && (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button loading={saving} onClick={() => save(null, null).then((ok) => ok && toast('Mensagem gerada de novo com os dados atuais'))}>Gerar de novo com os dados atuais</Button>
                <Button variant="secondary" disabled={saving} onClick={() => save(custom, hash).then((ok) => ok && toast('Sua versão foi mantida'))}>Manter minha versão</Button>
              </div>
            )}
          </div>
        )}

        {editing !== null ? (
          <div className="space-y-2">
            <label className="sr-only" htmlFor="welcome-text">Texto da mensagem</label>
            <Textarea id="welcome-text" rows={18} value={editing} maxLength={WELCOME_MAX} onChange={(e) => setEditing(e.target.value)} className="font-mono text-sm" />
            <p className="text-xs text-stone-500">{editing.length}/{WELCOME_MAX} caracteres. Use *texto* para negrito e _texto_ para itálico no WhatsApp.</p>
            <p className="text-xs font-medium text-stone-600">Prévia</p>
            <WaPreview text={editing} />
            <div className="flex flex-wrap gap-2">
              <Button loading={saving} onClick={saveEdit}>Salvar mensagem</Button>
              <Button variant="secondary" disabled={saving} onClick={() => setEditing(null)}>Cancelar</Button>
            </div>
          </div>
        ) : (
          <>
            <WaPreview text={current} />
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {canEdit && <Button variant="secondary" onClick={() => setEditing(current)}><Pencil className="size-4" />Editar</Button>}
              <Button onClick={() => copy(current, 'Mensagem')}><Copy className="size-4" />Copiar</Button>
              {canEdit && custom !== null && (
                <Button variant="secondary" disabled={saving} onClick={async () => {
                  if (await confirmAction({ title: 'Restaurar o modelo padrão?', message: 'Sua edição será descartada e a mensagem volta a ser gerada com os dados da loja.', confirmLabel: 'Restaurar padrão' })) void save(null, null).then((ok) => ok && toast('Modelo padrão restaurado'))
                }}><RotateCcw className="size-4" />Restaurar padrão</Button>
              )}
            </div>
          </>
        )}

        <div className="mt-4 rounded-control bg-stone-50 p-3 text-xs text-stone-600">
          O ORDENA não envia mensagens automaticamente. Para que ela seja enviada sozinha a quem chamar sua loja, cole-a em
          <strong> WhatsApp Business → Ferramentas comerciais → Mensagem de saudação</strong> (recurso oficial e gratuito do WhatsApp).
        </div>
      </Card>
    </div>
  )
}
