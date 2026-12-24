// Central de documentos legais (/legal, /legal/:slug) e pedido do titular (/privacidade/solicitar).
// Os textos vêm de docs/legal/*.md e aparecem como RASCUNHO até o proprietário publicar uma versão.
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileText, ShieldAlert } from 'lucide-react'
import { Logo } from '@/components/Logo'
import { LegalLinks, SUPPORT_EMAIL } from '@/components/LegalLinks'
import { Button, Field, Input, Select, Spinner, Textarea } from '@/components/ui'
import { parseMarkdown, type Block, type Inline } from '@/lib/legal/markdown'
import { LEGAL_DOCS, LEGAL_VERSION, legalBySlug, REQUEST_TYPES, REQUESTER_ROLES, subjectRequestMailto,
  validateSubjectRequest, type RequesterRole, type RequestType } from '@/lib/legal/catalog'

const files = import.meta.glob('../../../docs/legal/0*.md', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>
const loadDoc = (file: string) => {
  const key = Object.keys(files).find((k) => k.endsWith('/' + file))
  return key ? files[key]() : Promise.reject(new Error('documento não encontrado'))
}

function useTitle(title: string) {
  useEffect(() => {
    const prev = document.title
    document.title = `${title} · ORDENA`
    window.scrollTo(0, 0)
    return () => { document.title = prev }
  }, [title])
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Link to="/" aria-label="Página inicial do ORDENA"><Logo size="sm" /></Link>
          <nav aria-label="Documentos legais" className="flex gap-4 text-sm">
            <Link to="/legal" className="text-stone-700 underline-offset-2 hover:underline">Documentos</Link>
            <Link to="/privacidade/solicitar" className="text-stone-700 underline-offset-2 hover:underline">Meus dados</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">{children}</main>
      <footer className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-8 text-xs text-stone-500">
        <span>Contato: <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-ink underline">{SUPPORT_EMAIL}</a></span>
        <LegalLinks />
      </footer>
    </div>
  )
}

/** Faixa obrigatória enquanto nenhuma versão for publicada pelo proprietário. */
export function DraftBanner() {
  return (
    <div role="note" className="mb-6 flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <p><strong>RASCUNHO — em revisão, não vigente.</strong> Este texto ainda não vale como contrato nem como política.
        Os documentos em vigor são a <Link to="/privacidade" className="underline">Política de Privacidade</Link> e
        os <Link to="/termos" className="underline">Termos de Uso</Link>.</p>
    </div>
  )
}

function Inlines({ items }: { items: Inline[] }) {
  return <>{items.map((i, n) => i.kind === 'strong' ? <strong key={n} className="font-semibold text-ink">{i.text}</strong>
    : i.kind === 'code' ? <code key={n} className="rounded bg-stone-100 px-1 text-[13px]">{i.text}</code> : <span key={n}>{i.text}</span>)}</>
}

export function LegalBlocks({ blocks }: { blocks: Block[] }) {
  return (
    <article className="space-y-4 text-[15px] leading-relaxed text-stone-700">
      {blocks.map((b, n) => {
        switch (b.type) {
          case 'h1': return <h1 key={n} id={b.id} className="text-2xl font-semibold text-ink">{b.text}</h1>
          case 'h2': return <h2 key={n} id={b.id} className="scroll-mt-6 pt-4 text-lg font-semibold text-ink">{b.text}</h2>
          case 'h3': return <h3 key={n} id={b.id} className="pt-2 font-semibold text-ink">{b.text}</h3>
          case 'p': return <p key={n}><Inlines items={b.inlines} /></p>
          case 'quote': return <p key={n} className="rounded-md border-l-4 border-stone-300 bg-white px-4 py-3 text-sm text-stone-600"><Inlines items={b.inlines} /></p>
          case 'ul': return <ul key={n} className="list-disc space-y-1.5 pl-5">{b.items.map((it, k) => <li key={k}><Inlines items={it} /></li>)}</ul>
          case 'ol': return <ol key={n} className="list-decimal space-y-1.5 pl-5">{b.items.map((it, k) => <li key={k}><Inlines items={it} /></li>)}</ol>
        }
      })}
    </article>
  )
}

export function LegalIndex() {
  useTitle('Documentos legais')
  return (
    <Shell>
      <DraftBanner />
      <h1 className="text-2xl font-semibold text-ink">Documentos legais</h1>
      <p className="mt-2 text-sm text-stone-600">Versões em preparação ({LEGAL_VERSION}). Cada versão publicada fica registrada, com data, e as anteriores continuam disponíveis.</p>
      <ul className="mt-6 divide-y divide-line rounded-lg border border-line bg-white">
        {LEGAL_DOCS.map((d) => (
          <li key={d.slug}>
            <Link to={`/legal/${d.slug}`} className="flex items-start gap-3 p-4 hover:bg-stone-50">
              <FileText className="mt-0.5 size-5 shrink-0 text-stone-400" aria-hidden />
              <span><span className="block font-medium text-ink">{d.title}</span>
                <span className="block text-sm text-stone-600">{d.summary}</span>
                <span className="block text-xs text-stone-500">Para: {d.audience} · Rascunho {LEGAL_VERSION}</span></span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-stone-600">Quer acessar, corrigir ou excluir seus dados? <Link to="/privacidade/solicitar" className="font-medium text-ink underline">Faça sua solicitação</Link>.</p>
    </Shell>
  )
}

export function LegalDocPage() {
  const { slug } = useParams()
  const entry = legalBySlug(slug)
  const [loaded, setLoaded] = useState<{ file: string; blocks: Block[] | null } | null>(null)
  useTitle(entry?.title ?? 'Documento não encontrado')
  useEffect(() => {
    if (!entry) return
    let alive = true
    loadDoc(entry.file).then((md) => { if (alive) setLoaded({ file: entry.file, blocks: parseMarkdown(md) }) },
      () => { if (alive) setLoaded({ file: entry.file, blocks: null }) })
    return () => { alive = false }
  }, [entry])
  const current = entry && loaded?.file === entry.file ? loaded : null
  const blocks = current?.blocks ?? null
  const error = !!current && !current.blocks
  return (
    <Shell>
      <DraftBanner />
      {!entry ? <p>Documento não encontrado. <Link to="/legal" className="underline">Ver todos os documentos</Link>.</p>
        : error ? <p>Não foi possível abrir o documento agora. Tente de novo em instantes.</p>
        : !blocks ? <Spinner />
        : <LegalBlocks blocks={blocks} />}
      <p className="mt-10 text-sm"><Link to="/legal" className="underline">← Todos os documentos</Link></p>
    </Shell>
  )
}

export function SubjectRequestPage() {
  useTitle('Solicitação sobre seus dados')
  const [type, setType] = useState<RequestType>('access')
  const [role, setRole] = useState<RequesterRole>('customer')
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [store, setStore] = useState('')
  const [details, setDetails] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [ready, setReady] = useState<string | null>(null)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const req = { type, role, name, contact, store: role === 'customer' ? store : undefined, details }
    const v = validateSubjectRequest(req)
    setErr(v)
    if (v) { setReady(null); return }
    const href = subjectRequestMailto(req)
    setReady(href)
    window.location.href = href
  }
  return (
    <Shell>
      <h1 className="text-2xl font-semibold text-ink">Solicitação sobre seus dados</h1>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-stone-700">
        <p>Pela LGPD (art. 18), você pode pedir acesso, correção, exclusão, portabilidade e outras informações sobre seus dados.</p>
        <p><strong className="text-ink">Se você é cliente de uma loja</strong>, quem decide sobre seus dados é a loja. Fale com ela primeiro, porque ela consegue corrigir ou excluir seus dados na hora. Se não resolver, envie o pedido por aqui e ajudamos a encaminhar.</p>
        <p>Este formulário <strong className="text-ink">não grava nada</strong> no ORDENA: ele prepara um e-mail para {SUPPORT_EMAIL}, que você envia pelo seu aplicativo de e-mail. Respondemos em até 15 dias. Não envie senha, cartão ou documentos.</p>
      </div>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-lg border border-line bg-white p-5" noValidate>
        <Field label="O que você quer pedir?"><Select value={type} onChange={(e) => setType(e.target.value as RequestType)}>
          {REQUEST_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></Field>
        <Field label="Como você usa o ORDENA?"><Select value={role} onChange={(e) => setRole(e.target.value as RequesterRole)}>
          {REQUESTER_ROLES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></Field>
        <Field label="Seu nome"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" /></Field>
        <Field label="E-mail ou WhatsApp para resposta" hint="Use o mesmo contato informado na loja ou no cadastro, para localizarmos seus dados.">
          <Input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} autoComplete="email" /></Field>
        {role === 'customer' && <Field label="Nome da loja"><Input value={store} onChange={(e) => setStore(e.target.value)} maxLength={120} /></Field>}
        <Field label="Detalhes (opcional)"><Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} /></Field>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <Button type="submit">Preparar e-mail</Button>
        {ready && <p className="text-sm text-stone-600">Se o seu aplicativo de e-mail não abriu, <a href={ready} className="underline">clique aqui</a> ou escreva para {SUPPORT_EMAIL}.</p>}
      </form>
    </Shell>
  )
}
