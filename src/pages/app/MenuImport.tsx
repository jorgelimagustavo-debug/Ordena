import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ScanText, Upload } from 'lucide-react'
import { priceField, reviewBlockers } from '@/lib/importReview'
import { PreparingNote, useReadiness } from '@/components/PreparingBanner'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Badge, Button, Card, Checkbox, confirmAction, Field, Input, PageHeader, Select, Spinner, useToast } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'
import { AI_EXT, AI_FALLBACK, aiKindOf, aiReasonText, AiImportError, runAiImport, type AiStatus } from '@/lib/aiImport'
import { buildRows, FIELD_LABELS, guessColumns, hasHeader, readSpreadsheet, SheetError, TEMPLATE_CSV, type ColumnMap, type Field as SheetField, type Sheet } from '@/lib/spreadsheet'

interface ImportRow { id: string; file_name: string; status: 'uploaded' | 'processing' | 'review' | 'applied' | 'cancelled' | 'failed'; source_kind: string
  created_at: string; total_rows: number; skipped_rows: number; result: Record<string, unknown> | null }
interface Item { id: string; row_number: number; category: string | null; name: string; description: string | null; price: number | null
  price_text: string | null; issues: string[]; decision: 'create' | 'skip' | 'update'; duplicate_of: string | null; duplicate_in_file: boolean; allow_duplicate: boolean
  source_text: string | null; sizes: { label: string; price: number }[]; ai_issues: string[] }
interface Summary { status: string; create: number; update: number; skip: number; skipped_rows: number; total_rows: number; missing_price: number
  unconfirmed_duplicates: number; invalid_updates: number; new_categories: number; products_used: number; products_max: number
  categories_used: number; categories_max: number; fits_products: boolean; fits_categories: boolean; ready: boolean }
interface Existing { id: string; name: string; price: number; is_active: boolean }

const FIELDS: SheetField[] = ['name', 'price', 'category', 'description']
const colName = (i: number) => { let s = '', n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default function MenuImport() {
  return <FeatureGate feature="product_management" permission="products.create"><MenuImportInner /></FeatureGate>
}

function MenuImportInner() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const { slug } = useParams()
  const run = useAction()
  const toast = useToast()
  const [sheet, setSheet] = useState<(Sheet & { fileName: string }) | null>(null)
  const [map, setMap] = useState<ColumnMap>({ name: -1, category: -1, description: -1, price: -1 })
  const [skipHeader, setSkipHeader] = useState(true)
  const [reading, setReading] = useState(false)
  const [sending, setSending] = useState(false)
  const [importId, setImportId] = useState<string | null>(null)
  const readiness = useReadiness()
  const imports = useData<ImportRow[]>(() => supabase.from('menu_imports').select('id, file_name, status, source_kind, created_at, total_rows, skipped_rows, result')
    .eq('tenant_id', tid).order('created_at', { ascending: false }).limit(8), [tid])
  // leitura por IA: configurada no servidor? disponível para esta loja (limites e teto mensal)?
  const [ai, setAi] = useState<{ configured: boolean; status: AiStatus | null } | null>(null)
  const [aiStep, setAiStep] = useState<'preparing' | 'uploading' | 'reading' | null>(null)
  const loadAi = useCallback(async () => {
    const [h, st] = await Promise.all([
      supabase.functions.invoke('menu-import-extract', { body: { action: 'health' } }),
      supabase.rpc('ai_import_status', { p_tenant: tid }),
    ])
    setAi({ configured: !h.error && !!(h.data as { configured?: boolean })?.configured, status: st.error ? null : (st.data as AiStatus) })
  }, [tid])
  useEffect(() => { loadAi() }, [loadAi])
  const aiBlocked = !ai ? null : !ai.configured ? aiReasonText('not_configured') : !ai.status ? aiReasonText('disabled')
    : !ai.status.available ? aiReasonText(ai.status.reason, ai.status.daily_limit) : null

  async function onFile(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    if (aiKindOf(file.name)) { await readWithAi(file); return }
    if (/\.(heic|heif)$/i.test(file.name)) { toast('Foto em HEIC não é aceita. No iPhone, escolha a foto pela galeria (ela é convertida para JPG) ou tire um print.', 'error'); return }
    setReading(true)
    try {
      const s = await readSpreadsheet(file.name, new Uint8Array(await file.arrayBuffer()))
      const guess = guessColumns(s.rows[0] ?? [])
      setSheet({ ...s, fileName: file.name }); setMap(guess); setSkipHeader(hasHeader(guess))
    } catch (e) {
      toast(e instanceof SheetError ? e.message : 'Não foi possível ler a planilha. Salve como .xlsx ou CSV e tente de novo.', 'error')
    } finally { setReading(false) }
  }
  async function readWithAi(file: File) {
    if (aiBlocked) { toast(`${aiBlocked} ${AI_FALLBACK}`, 'error'); return }
    try {
      const id = await runAiImport(tid, file, setAiStep)
      setImportId(id)
    } catch (e) {
      toast(e instanceof AiImportError ? e.message : 'Não foi possível ler o arquivo agora. Tente de novo em alguns minutos.', 'error')
    } finally {
      setAiStep(null); imports.reload(); loadAi()
    }
  }
  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'modelo-cardapio-ordena.csv'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const rows = useMemo(() => (sheet ? buildRows(sheet.rows, map, skipHeader) : []), [sheet, map, skipHeader])
  async function send() {
    if (!sheet || map.name < 0 || !rows.length || sending) return
    setSending(true)
    const id = await run<string>(() => supabase.rpc('create_menu_import', { p_tenant: tid, p_kind: sheet.kind, p_file_name: sheet.fileName, p_rows: rows }))
    setSending(false)
    if (id) { setSheet(null); setImportId(id); imports.reload() }
  }

  if (importId) return <Review importId={importId} onClose={() => { setImportId(null); imports.reload() }} />

  const header = sheet?.rows[0] ?? []
  const width = Math.max(0, ...(sheet?.rows.slice(0, 50).map((r) => r.length) ?? [0]))
  const pending = (imports.data ?? []).filter((i) => i.status === 'review' || i.status === 'processing')
  return (
    <div className="space-y-6">
      <PageHeader title="Importar cardápio" subtitle="Envie uma planilha, revise e só então os produtos entram no cardápio."
        actions={<Link to={`/app/${slug}/cardapio`} className="text-sm font-medium text-stone-600 underline">Voltar ao cardápio</Link>} />
      <PreparingNote published={readiness?.published ?? null} />

      {pending.length > 0 && !sheet && (
        <Card title="Aguardando sua revisão">
          <ul className="divide-y divide-stone-100">
            {pending.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-sm"><span className="font-medium">{i.file_name}</span>
                  <span className="text-stone-500"> · {new Date(i.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></span>
                {i.status === 'processing' ? <span className="text-sm text-stone-500">Lendo com IA…</span>
                  : <Button variant="secondary" onClick={() => setImportId(i.id)}>Continuar revisão</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!sheet ? (
        <Card title="1. Escolha a planilha">
          <div className="space-y-4 text-sm text-stone-700">
            <p>Aceitamos <b>Excel (.xlsx)</b> e <b>CSV</b>, até 5 MB e 1.000 produtos. Uma linha por produto, com as colunas:</p>
            <div className="overflow-x-auto"><table className="text-left text-xs">
              <thead className="text-stone-500"><tr><th className="pr-4">categoria</th><th className="pr-4">produto</th><th className="pr-4">descricao</th><th>preco</th></tr></thead>
              <tbody><tr><td className="pr-4">opcional</td><td className="pr-4">obrigatório</td><td className="pr-4">opcional</td><td>ex.: 29,90</td></tr></tbody>
            </table></div>
            <p className="text-xs text-stone-500">Os nomes das colunas podem ser outros (ex.: "Item", "Valor"): você confirma no próximo passo.
              Fórmulas não são executadas. Nada é gravado antes da sua revisão.</p>
            <div className="flex flex-wrap gap-2">
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-control bg-ink px-4 py-2 text-sm font-medium text-white ${reading ? 'opacity-60' : ''}`}>
                <Upload className="size-4" />{reading ? 'Lendo…' : 'Escolher arquivo'}
                <input type="file" className="sr-only" disabled={reading} aria-label="Arquivo da planilha"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => onFile(e.currentTarget)} />
              </label>
              <Button variant="secondary" onClick={downloadTemplate}><Download className="size-4" />Baixar modelo (CSV)</Button>
            </div>
          </div>
        </Card>
      ) : null}

      {!sheet && (
        <Card title={<span className="flex items-center gap-2"><ScanText className="size-4" />Ou envie o cardápio em PDF ou foto</span>}>
          <div className="space-y-3 text-sm text-stone-700">
            <p>A IA lê o arquivo e monta a lista para você <b>revisar</b>. Nada entra no cardápio antes da sua aprovação.</p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-stone-500">
              <li>PDF (até {ai?.status?.max_pages ?? 10} páginas) ou foto JPG, PNG ou WebP, até 10 MB. Foto nítida, de frente e bem iluminada.</li>
              <li>A IA só copia o que está escrito: preço que ela não consegue confirmar no arquivo fica <b>em branco</b> para você preencher.</li>
              <li>O arquivo é lido pelo Google Gemini e <b>apagado</b> logo depois da leitura.</li>
            </ul>
            {aiStep ? (
              <div role="status" className="flex items-center gap-3 rounded-control bg-stone-50 p-3">
                <Spinner />
                <span>{aiStep === 'preparing' ? 'Preparando o arquivo…' : aiStep === 'uploading' ? 'Enviando o arquivo…' : 'Lendo o cardápio com IA… isso pode levar até 1 minuto.'}</span>
              </div>
            ) : aiBlocked ? (
              <p role="alert" className="rounded-control bg-warning-50 p-3 text-warning-900">{aiBlocked} {AI_FALLBACK}{' '}
                <Link className="underline" to={`/app/${slug}/cardapio`}>Ir ao cardápio</Link></p>
            ) : (
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-control bg-ink px-4 py-2 text-sm font-medium text-white ${!ai ? 'opacity-60' : ''}`}>
                <ScanText className="size-4" />{ai ? 'Enviar PDF ou foto' : 'Verificando…'}
                <input type="file" className="sr-only" disabled={!ai || !!aiStep} aria-label="Arquivo PDF ou foto do cardápio"
                  accept={AI_EXT.map((e) => '.' + e).join(',') + ',application/pdf,image/jpeg,image/png,image/webp'} onChange={(e) => onFile(e.currentTarget)} />
              </label>
            )}
          </div>
        </Card>
      )}

      {!sheet ? null : (
        <Card title={<span className="flex items-center gap-2"><FileSpreadsheet className="size-4" />2. Confirme as colunas — {sheet.fileName}</span>}>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <Field key={f} label={FIELD_LABELS[f] + (f === 'name' ? ' (obrigatório)' : '')}>
                  <Select value={map[f]} onChange={(e) => setMap((m) => ({ ...m, [f]: Number(e.target.value) }))}>
                    <option value={-1}>— não usar —</option>
                    {Array.from({ length: width }, (_, i) => (
                      <option key={i} value={i}>Coluna {colName(i)}{skipHeader && header[i] !== undefined && header[i] !== '' ? `: ${String(header[i]).slice(0, 30)}` : ''}</option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            <Checkbox label="A primeira linha é o cabeçalho (nomes das colunas)" checked={skipHeader} onChange={setSkipHeader} />
            {map.name < 0 && <p role="alert" className="rounded-control bg-warning-50 p-2 text-sm text-warning-800">Escolha a coluna com o nome do produto.</p>}
            <div>
              <p className="mb-1 text-xs font-medium text-stone-500">Prévia ({plural(rows.length, 'linha', 'linhas')} com dados)</p>
              <div className="overflow-x-auto rounded-control border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500"><tr>{FIELDS.map((f) => <th key={f} className="p-2">{FIELD_LABELS[f]}</th>)}</tr></thead>
                  <tbody className="divide-y divide-stone-100">{rows.slice(0, 5).map((r, i) => (
                    <tr key={i}>{FIELDS.map((f) => <td key={f} className="max-w-[12rem] truncate p-2">{String(r[f])}</td>)}</tr>))}</tbody>
                </table>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setSheet(null)}>Escolher outro arquivo</Button>
              <Button disabled={map.name < 0 || !rows.length || sending} loading={sending} onClick={send}>Enviar para revisão</Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}

function Review({ importId, onClose }: { importId: string; onClose: () => void }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const { slug } = useParams()
  const run = useAction()
  const imp = useData<ImportRow>(() => supabase.from('menu_imports').select('id, file_name, status, source_kind, created_at, total_rows, skipped_rows, result').eq('id', importId).single(), [importId])
  const items = useData<Item[]>(() => supabase.from('menu_import_items').select('*').eq('import_id', importId).order('row_number'), [importId])
  const existing = useData<Existing[]>(() => supabase.from('products').select('id, name, price, is_active').eq('tenant_id', tid), [tid])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [filter, setFilter] = useState<'all' | 'attention'>('all')
  const [activate, setActivate] = useState(true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Record<string, number | boolean> | null>(null)
  const preparing = useReadiness()?.published === false
  const loadSummary = useCallback(async () => {
    const r = await supabase.rpc('menu_import_summary', { p_import: importId })
    if (!r.error) setSummary(r.data as Summary)
  }, [importId])
  useEffect(() => { loadSummary() }, [loadSummary])
  // o resumo recalcula duplicados no servidor; recarrega os itens (e os produtos da loja, para o selo "Já existe") depois dele
  useEffect(() => { if (summary) { items.reload(); existing.reload() } }, [summary?.unconfirmed_duplicates]) // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map((existing.data ?? []).map((p) => [p.id, p])), [existing.data])
  async function patch(it: Item, p: Record<string, unknown>) {
    const r = await run<Item>(() => supabase.rpc('update_menu_import_item', { p_item: it.id, p_patch: p }))
    if (r) items.setData((cur) => (cur ?? []).map((x) => (x.id === r.id ? r : x)))
    else items.reload()
    loadSummary()
  }
  async function apply() {
    if (!summary?.ready || busy) return
    setBusy(true)
    const r = await run<Record<string, number | boolean>>(() => supabase.rpc('apply_menu_import', { p_import: importId, p_activate: activate }))
    setBusy(false)
    if (r) { setResult(r); t.reload() } else { loadSummary(); items.reload() }
  }
  async function cancel() {
    if (!(await confirmAction({ title: 'Cancelar esta importação?', message: 'Nada será adicionado ao cardápio.', confirmLabel: 'Cancelar importação', cancelLabel: 'Voltar', tone: 'danger' }))) return
    const r = await run(() => supabase.rpc('cancel_menu_import', { p_import: importId }), 'Importação cancelada')
    if (r) onClose()
  }

  if (imp.loading || items.loading || !summary) return <Spinner />
  const done = result ?? (imp.data?.status === 'applied' ? (imp.data.result as Record<string, number | boolean>) : null)
  if (done) {
    return (
      <div className="space-y-6">
        <PageHeader title="Importação concluída" />
        <Card>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-6 text-success-600" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">{plural(Number(done.created), 'produto criado', 'produtos criados')}{done.activated ? '' : ' (desativados)'}.</p>
              {Number(done.updated) > 0 && <p>{plural(Number(done.updated), 'preço atualizado', 'preços atualizados')}.</p>}
              {Number(done.with_sizes) > 0 && <p>{plural(Number(done.with_sizes), 'produto com tamanhos', 'produtos com tamanhos')} (grupo "Tamanho").</p>}
              {Number(done.categories_created) > 0 && <p>{plural(Number(done.categories_created), 'categoria nova', 'categorias novas')}.</p>}
              {Number(done.skipped) > 0 && <p className="text-stone-500">{plural(Number(done.skipped), 'item ignorado', 'itens ignorados')}.</p>}
              <p className="text-stone-500">Nenhum produto existente foi apagado. Pedidos antigos não mudam.</p>
              {!done.activated && Number(done.created) > 0 && <p className="text-stone-500">Para mostrar na loja depois: no cardápio, marque os produtos e toque em "Ativar".</p>}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/app/${slug}/cardapio`} className="inline-flex items-center rounded-control bg-ink px-4 py-2 text-sm font-medium text-white">Ver cardápio</Link>
            <Button variant="secondary" onClick={onClose}>Importar outra planilha</Button>
          </div>
        </Card>
      </div>
    )
  }
  if (imp.data?.status !== 'review') {
    return <Card><p className="text-sm">Esta importação foi cancelada.</p><Button className="mt-3" variant="secondary" onClick={onClose}>Voltar</Button></Card>
  }

  const list = (items.data ?? []).filter((it) => filter === 'all' || it.issues.length > 0)
  const attention = (items.data ?? []).filter((i) => i.issues.length).length
  const blockers = reviewBlockers(summary)
  const after = summary.products_used + summary.create
  const isAi = imp.data?.source_kind === 'pdf' || imp.data?.source_kind === 'image'
  return (
    <div className="space-y-6 pb-4">
      <PageHeader title="Revisar importação" subtitle={imp.data?.file_name} />
      {isAi && (
        <div role="note" className="rounded-card border border-info-200 bg-info-50 p-3 text-sm text-info-900">
          <p className="font-medium">Lido por IA: confira cada item com o trecho lido do arquivo.</p>
          <p className="mt-1">A IA só copia o que está escrito. Preço que ela não conseguiu confirmar no arquivo ficou em branco.
            {(imp.data?.skipped_rows ?? 0) > 0 && ` ${plural(imp.data!.skipped_rows, 'item foi descartado', 'itens foram descartados')} por não conferir com o arquivo.`}</p>
        </div>
      )}
      <Card title="Resumo">
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p><b>{summary.create}</b> a criar · <b>{summary.update}</b> a atualizar · <b>{summary.skip}</b> ignorados</p>
          <p>{summary.new_categories > 0 ? plural(summary.new_categories, 'categoria nova', 'categorias novas') : 'Nenhuma categoria nova'}</p>
          <p className={summary.fits_products ? '' : 'font-semibold text-danger-700'}>
            Produtos no plano: {summary.products_used} → {after}{summary.products_max >= 0 ? ` de ${summary.products_max}` : ' (sem limite)'}</p>
          {summary.skipped_rows > 0 && !isAi && <p className="text-stone-500">{plural(summary.skipped_rows, 'linha sem nome foi descartada', 'linhas sem nome foram descartadas')}.</p>}
        </div>
        <ul className="mt-3 space-y-1 text-sm">
          {summary.missing_price > 0 && <li className="flex gap-2 text-warning-800"><AlertTriangle className="size-4 shrink-0" />{plural(summary.missing_price, 'produto precisa', 'produtos precisam')} de preço (ou marque "Ignorar").</li>}
          {summary.unconfirmed_duplicates > 0 && <li className="flex gap-2 text-warning-800"><AlertTriangle className="size-4 shrink-0" />O cardápio mudou desde o envio: revise os itens marcados como duplicados.</li>}
          {!summary.fits_products && <li className="flex gap-2 text-danger-700"><AlertTriangle className="size-4 shrink-0" />Passa do limite de produtos do plano. Marque alguns como "Ignorar" ou <Link className="underline" to={`/app/${slug}/assinatura`}>veja os planos</Link>.</li>}
          {!summary.fits_categories && <li className="flex gap-2 text-danger-700"><AlertTriangle className="size-4 shrink-0" />Passa do limite de categorias do plano.</li>}
        </ul>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant={filter === 'all' ? 'primary' : 'secondary'} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos ({items.data?.length ?? 0})</Button>
        <Button variant={filter === 'attention' ? 'primary' : 'secondary'} aria-pressed={filter === 'attention'} onClick={() => setFilter('attention')}>
          Com aviso ({attention})</Button>
      </div>

      <ul className="space-y-2">
        {list.map((it) => {
          const dup = it.duplicate_of ? byId.get(it.duplicate_of) : undefined
          const skip = it.decision === 'skip'
          const needsPrice = !skip && it.decision === 'create' && it.issues.some((x) => x.endsWith('price'))
          return (
            <li key={it.id} className={`rounded-card border bg-white p-3 ${skip ? 'border-line bg-stone-50' : needsPrice ? 'border-warning-400 ring-1 ring-warning-200' : 'border-line'}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className={`font-semibold ${skip ? 'text-stone-500 line-through decoration-stone-300' : 'text-ink'}`}>{it.name}</p>
                  <p className="text-xs text-stone-600">Linha {it.row_number}{it.category ? ` · ${it.category}` : ' · sem categoria'}{it.description ? ` · ${it.description}` : ''}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {it.issues.includes('duplicate_existing') && <Badge tone="orange">Já existe{dup ? `: ${dup.name} (${money(dup.price)}${dup.is_active ? '' : ', inativo'})` : ''}</Badge>}
                    {it.issues.includes('duplicate_in_file') && <Badge tone="orange">Repetido na planilha</Badge>}
                    {it.issues.includes('missing_price') && <Badge tone="orange">Sem preço</Badge>}
                    {it.issues.includes('invalid_price') && <Badge tone="orange">Preço ilegível: "{it.price_text}"</Badge>}
                    {it.ai_issues.includes('price_unverified') && <Badge tone="orange">Preço não confirmado no arquivo</Badge>}
                    {it.ai_issues.includes('ambiguous_price') && <Badge tone="orange">Mais de um preço no trecho</Badge>}
                    {it.ai_issues.includes('sizes_unverified') && <Badge tone="orange">Tamanhos não conferem</Badge>}
                    {it.ai_issues.includes('description_removed') && <Badge>Descrição não confirmada (removida)</Badge>}
                  </div>
                  {it.sizes.length > 0 && <p className="mt-1 text-xs text-stone-700">Tamanhos: {it.sizes.map((z) => `${z.label} ${money(z.price)}`).join(' · ')}
                    <span className="text-stone-500"> (vira o grupo "Tamanho"; mudar o preço desfaz os tamanhos)</span></p>}
                  {it.source_text && <p className="mt-2 break-words rounded-control border-l-2 border-info-300 bg-info-50/60 px-2.5 py-1.5 text-xs text-stone-700"><span className="font-medium text-info-900">Lido no arquivo:</span> “{it.source_text}”</p>}
                </div>
                <div className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-[110px_190px]">
                  <Input aria-label={`Preço de ${it.name}`} inputMode="decimal" placeholder={needsPrice ? 'Falta o preço' : 'Preço'} defaultValue={priceField(it.price)}
                    key={`${it.id}-${it.price}`} disabled={skip} aria-invalid={needsPrice || undefined}
                    className={needsPrice ? 'border-warning-400! bg-warning-50! placeholder:font-medium placeholder:text-warning-800!' : undefined}
                    onBlur={(e) => { const v = e.target.value.trim(); if (v !== priceField(it.price)) patch(it, { price: v || null }) }} />
                  <Select aria-label={`Decisão para ${it.name}`} value={it.decision} onChange={(e) => patch(it, { decision: e.target.value })}>
                    <option value="create">{it.duplicate_of || it.duplicate_in_file ? 'Criar mesmo assim' : 'Criar'}</option>
                    <option value="skip">Ignorar</option>
                    {it.duplicate_of && <option value="update">Atualizar preço do existente</option>}
                  </Select>
                </div>
              </div>
            </li>
          )
        })}
      </ul>

      <div className="sticky bottom-[calc(var(--panel-bottom,0px)+0.75rem)] z-20 space-y-2 rounded-sheet border border-line bg-white/95 px-3 py-2.5 shadow-lg backdrop-blur">
        <Checkbox label={<>Mostrar os novos produtos na loja agora{preparing && <span className="text-stone-500"> (a loja ainda está em preparação)</span>}</>} checked={activate} onChange={setActivate} />
        {blockers.length > 0 && (
          <p className="flex items-start gap-1.5 text-xs font-medium text-warning-900">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>Para importar: {blockers.join('; ')}.{filter === 'all' && attention > 0 && <>{' '}
              <button type="button" className="underline" onClick={() => { setFilter('attention'); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Ver itens com aviso</button></>}</span>
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" className="shrink-0" onClick={cancel} disabled={busy}>Cancelar<span className="sr-only sm:not-sr-only"> importação</span></Button>
          <Button className="min-h-10 flex-1 sm:flex-none" onClick={apply} disabled={!summary.ready || busy} loading={busy}>
            Importar {summary.create > 0 ? plural(summary.create, 'produto', 'produtos') : ''}{summary.update > 0 ? `${summary.create > 0 ? ' e ' : ''}${plural(summary.update, 'preço', 'preços')}` : ''}</Button>
        </div>
      </div>
    </div>
  )
}
