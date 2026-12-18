import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SortableList } from '@/components/ui/sortable'
import { ArrowDown, ArrowUp, FileSpreadsheet, ImagePlus, Loader2, Pencil, Plus, Ruler, Trash2, X } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Badge, Button, Card, Checkbox, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, PageSkeleton, Select, Textarea, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, useAction } from '@/components/gates'
import { groupProblem, moveItem, PRICE_KINDS, priceParams, SIZE_PRESET, type PriceKind } from '@/lib/menuBulk'
import { PreparingNote, useReadiness } from '@/components/PreparingBanner'
import { canMarkSoldOut, SoldOutToggle } from '@/components/SoldOutToggle'

type BulkAction = 'activate' | 'deactivate' | 'feature' | 'unfeature' | 'move' | 'price'
const BULK_DONE: Record<BulkAction, string> = { activate: 'ativado(s)', deactivate: 'desativado(s)', feature: 'destacado(s)',
  unfeature: 'sem destaque', move: 'movido(s)', price: 'com preço atualizado' }
interface PricePreview { count: number; items: { id: string; name: string; price: number; new_price: number }[] }

interface Category { id: string; name: string; description: string | null; sort_order: number; is_active: boolean }
interface Addon { id?: string; key?: string; name: string; price: number; is_active: boolean }
interface Group { id?: string; key?: string; name: string; min_select: number; max_select: number; product_addons: Addon[] }

// Chave estável para linhas editáveis: o índice mudaria ao remover uma linha e remontaria os campos seguintes.
let keySeq = 0
const newKey = () => `k${++keySeq}`
const withKeys = (gs: Group[]): Group[] => gs.map((g) => ({ ...g, key: g.key ?? g.id ?? newKey(), product_addons: g.product_addons.map((a) => ({ ...a, key: a.key ?? a.id ?? newKey() })) }))
const emptyAddon = (): Addon => ({ key: newKey(), name: '', price: 0, is_active: true })
interface Product { id: string; category_id: string | null; name: string; description: string | null; price: number; image_path: string | null
  is_active: boolean; is_featured: boolean; sort_order: number; track_stock: boolean; sold_out_until?: string | null; product_addon_groups?: Group[] }

export default function Menu() {
  return <FeatureGate feature="product_management" permission="products.view"><MenuInner /></FeatureGate>
}

const UPLOAD_TIMEOUT_MS = 60_000

export async function uploadImage(tenantId: string, file: File, kind: string): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|avif)$/.test(file.type)) throw new Error('Formato de imagem não suportado. Use PNG, JPG ou WEBP.')
  if (file.size > 5 * 1024 * 1024) throw new Error('Imagem maior que 5 MB. Escolha uma foto menor.')
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg'
  const path = `${tenantId}/${kind}/${crypto.randomUUID()}.${ext}`
  // Sem limite de tempo, uma conexão travada (ex.: app em segundo plano no celular) deixava "Enviando…" para sempre.
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('O envio da imagem demorou demais. Verifique a conexão e tente de novo.')), UPLOAD_TIMEOUT_MS)
  })
  try {
    const { error } = await Promise.race([supabase.storage.from('tenant-public').upload(path, file, { cacheControl: '31536000', upsert: false }), timeout])
    if (error) throw new Error('Não foi possível enviar a imagem. Tente de novo.')
  } finally { clearTimeout(timer) }
  await supabase.from('storage_assets').insert({ tenant_id: tenantId, bucket: 'tenant-public', path, kind })
  return path
}

function MenuInner() {
  const t = useTenant()
  const run = useAction()
  const toast = useToast()
  const tid = t.tenant.tenant_id
  const cats = useData<Category[]>(() => supabase.from('categories').select('*').eq('tenant_id', tid).order('sort_order').order('name'), [tid])
  const prods = useData<Product[]>(() => supabase.from('products').select('*').eq('tenant_id', tid).order('sort_order').order('name'), [tid])
  const [cat, setCat] = useState<Partial<Category> | null>(null)
  const [prod, setProd] = useState<Partial<Product> | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  // adicionais do produto aberto: enquanto não chegam do servidor, nada de editar ou salvar (salvar substitui o conjunto)
  const [groupsState, setGroupsState] = useState<'loading' | 'ready' | 'error'>('ready')
  const [uploading, setUploading] = useState(false)
  // identifica o formulário aberto: um envio que termina depois de fechar/trocar de produto é ignorado
  const formSeq = useRef(0)
  const canEdit = t.can('products.edit')
  const canSoldOut = canMarkSoldOut(t)
  // edição em massa e reordenação (etapa 6)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [bulkModal, setBulkModal] = useState<'move' | 'price' | null>(null)
  const [moveTo, setMoveTo] = useState('')
  const [priceKind, setPriceKind] = useState<PriceKind>('up_percent')
  const [priceVal, setPriceVal] = useState('')
  const [preview, setPreview] = useState<PricePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [reordering, setReordering] = useState(false)
  const [groupError, setGroupError] = useState<string | null>(null)
  const readiness = useReadiness()

  function toggle(ids: string[], on: boolean) {
    setSel((cur) => { const n = new Set(cur); for (const id of ids) { if (on) n.add(id); else n.delete(id) } return n })
  }
  async function bulk(action: BulkAction, value: object = {}) {
    if (!sel.size || busy) return
    setBusy(true)
    const r = await run<{ selected: number; changed: number }>(() => supabase.rpc('bulk_update_products',
      { p_tenant: tid, p_ids: [...sel], p_action: action, p_value: value }))
    setBusy(false)
    if (!r) { prods.reload(); return }
    toast(r.changed ? `${r.changed} produto(s) ${BULK_DONE[action]}.` : 'Nada mudou: os produtos já estavam assim.')
    setSel(new Set()); setBulkModal(null); setPreview(null); prods.reload()
  }
  function openPrice() { setPriceKind('up_percent'); setPriceVal(''); setPreview(null); setBulkModal('price') }
  async function previewPrice() {
    const params = priceParams(priceKind, priceVal)
    if (typeof params === 'string') return toast(params, 'error')
    setBusy(true)
    const r = await run<PricePreview>(() => supabase.rpc('bulk_update_products',
      { p_tenant: tid, p_ids: [...sel], p_action: 'price', p_value: params, p_dry_run: true }))
    setBusy(false)
    if (r) setPreview(r)
  }
  async function applyPrice() {
    const params = priceParams(priceKind, priceVal)
    if (typeof params === 'string') return toast(params, 'error')
    await bulk('price', params)
  }
  // Reordenação: troca com o vizinho na tela na hora e grava a lista inteira no servidor.
  async function moveCategory(index: number, dir: -1 | 1) {
    const list = cats.data ?? []
    const next = moveItem(list, index, dir)
    if (!next || reordering) return
    setReordering(true); cats.setData(next)
    await run(() => supabase.rpc('reorder_categories', { p_tenant: tid, p_ids: next.map((c) => c.id) }))
    await cats.reload() // confirma com o servidor (e desfaz na tela se a gravação falhou)
    setReordering(false)
  }
  async function moveProduct(categoryId: string | null, items: Product[], index: number, dir: -1 | 1) {
    const next = moveItem(items, index, dir)
    if (next) await reorderProducts(categoryId, next)
  }
  // Arraste (dnd kit) e setas chegam aqui: uma gravação só, com a lista inteira na ordem nova.
  async function reorderProducts(categoryId: string | null, next: Product[]) {
    if (reordering) return
    setReordering(true)
    const pos = new Map(next.map((p, i) => [p.id, (i + 1) * 10]))
    prods.setData((cur) => (cur ?? []).map((p) => (pos.has(p.id) ? { ...p, sort_order: pos.get(p.id)! } : p))
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)))
    await run(() => supabase.rpc('reorder_products', { p_tenant: tid, p_category: categoryId, p_ids: next.map((p) => p.id) }))
    await prods.reload() // confirma com o servidor (e desfaz na tela se a gravação falhou)
    setReordering(false)
  }
  const nextOrder = (xs: { sort_order: number }[]) => xs.reduce((m, x) => Math.max(m, x.sort_order), 0) + 10

  async function saveCat() {
    if (!cat?.name) return
    // categoria nova entra no fim da lista; a ordem se ajusta pelas setas
    const payload = { tenant_id: tid, name: cat.name, description: cat.description ?? null,
      sort_order: cat.id ? (cat.sort_order ?? 0) : nextOrder(cats.data ?? []), is_active: cat.is_active ?? true }
    const r = await run(() => cat.id ? supabase.from('categories').update(payload).eq('id', cat.id).select() : supabase.from('categories').insert(payload).select(), 'Categoria salva')
    if (r) { setCat(null); cats.reload(); t.reload() }
  }
  async function delCat(c: Category) {
    if (!(await confirmAction({ title: `Excluir a categoria "${c.name}"?`, message: 'Os produtos ficarão sem categoria.', confirmLabel: 'Excluir categoria', tone: 'danger' }))) return
    await run(() => supabase.from('categories').delete().eq('id', c.id), 'Categoria excluída'); cats.reload(); prods.reload(); t.reload()
  }
  async function openProduct(p: Partial<Product>) {
    const seq = ++formSeq.current
    setProd(p); setUploading(false); setGroupError(null); setGroups([])
    if (p.id) {
      setGroupsState('loading')
      const { data, error } = await supabase.from('product_addon_groups').select('id, name, min_select, max_select, product_addons(id, name, price, is_active)').eq('product_id', p.id).order('sort_order')
      if (seq !== formSeq.current) return
      if (error) { setGroupsState('error'); return }
      setGroups(withKeys((data ?? []) as Group[])); setGroupsState('ready')
    } else setGroupsState('ready')
  }
  function closeProduct() { formSeq.current++; setProd(null); setUploading(false) }
  // ?produto=<id> (link do ORDENA Insight): abre a edição do produto, só para quem pode editar
  const [params, setParams] = useSearchParams()
  const linked = params.get('produto')
  useEffect(() => {
    if (!linked || !prods.data) return
    const hit = prods.data.find((p) => p.id === linked)
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      if (hit && canEdit) void openProduct(hit)
      setParams((p) => { p.delete('produto'); return p }, { replace: true })
    })
    return () => { alive = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- abre uma vez quando a lista chega
  }, [linked, prods.data === null])
  async function saveProduct() {
    if (!prod?.name) return
    if (groupsState !== 'ready') return toast('Aguarde: os adicionais deste produto ainda não foram carregados.', 'error')
    const problem = groupProblem(groups)
    setGroupError(problem)
    if (problem) return toast(problem, 'error')
    // produto novo entra no fim da categoria
    const sortOrder = prod.id ? (prod.sort_order ?? 0) : nextOrder((prods.data ?? []).filter((x) => x.category_id === (prod.category_id || null)))
    const payload = { tenant_id: tid, name: prod.name, description: prod.description ?? null, price: Number(prod.price ?? 0), category_id: prod.category_id || null,
      image_path: prod.image_path ?? null, is_active: prod.is_active ?? true, is_featured: prod.is_featured ?? false, sort_order: sortOrder,
      track_stock: prod.track_stock ?? false }
    const saved = await run<Product[]>(() => prod.id ? supabase.from('products').update(payload).eq('id', prod.id).select() : supabase.from('products').insert(payload).select())
    if (!saved?.[0]) return
    const pid = saved[0].id
    // sincroniza grupos de adicionais (substitui o conjunto)
    const { error: delErr } = await supabase.from('product_addon_groups').delete().eq('product_id', pid)
    if (delErr) return toast('Produto salvo, mas não foi possível atualizar os adicionais.', 'error')
    for (const [i, g] of groups.entries()) {
      if (!g.name.trim()) continue
      const { data: gr, error } = await supabase.from('product_addon_groups').insert({ tenant_id: tid, product_id: pid, name: g.name, min_select: g.min_select,
        max_select: Math.max(g.max_select, g.min_select, 1), sort_order: i }).select().single()
      if (error) { toast('Erro ao salvar adicionais.', 'error'); break }
      const addons = g.product_addons.filter((a) => a.name.trim()).map((a, k) => ({ tenant_id: tid, group_id: gr.id, name: a.name, price: Number(a.price || 0), is_active: a.is_active, sort_order: k }))
      if (addons.length) await supabase.from('product_addons').insert(addons)
    }
    toast('Produto salvo'); closeProduct(); prods.reload(); t.reload()
  }
  async function delProduct(p: Product) {
    if (!(await confirmAction({ title: `Excluir "${p.name}" de vez?`, message: 'Pedidos antigos continuam com o histórico.\n\nPara só tirar da loja (e poder voltar depois), cancele e use "Desativar".', confirmLabel: 'Excluir produto', tone: 'danger' }))) return
    await run(() => supabase.from('products').delete().eq('id', p.id), 'Produto excluído'); toggle([p.id], false); prods.reload(); t.reload()
  }
  async function onImage(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = '' // permite escolher o mesmo arquivo de novo depois de um erro
    if (!file || !prod) return
    const seq = formSeq.current
    setUploading(true)
    try {
      const path = await uploadImage(tid, file, 'product')
      // atualização funcional: preserva o que foi digitado durante o envio
      if (seq === formSeq.current) setProd((cur) => (cur ? { ...cur, image_path: path } : cur))
    } catch (e) { if (seq === formSeq.current) toast((e as Error).message || 'Falha no envio da imagem', 'error') }
    finally { if (seq === formSeq.current) setUploading(false) }
  }

  if ((cats.error && !cats.data) || (prods.error && !prods.data)) return <LoadError message={cats.error ?? prods.error} onRetry={() => { cats.reload(); prods.reload() }} />
  if (cats.loading || prods.loading) return <PageSkeleton label="Carregando cardápio…" rows={5} />
  const byCat = (id: string | null) => (prods.data ?? []).filter((p) => p.category_id === id)
  const realCats = cats.data ?? []
  const arrowCls = 'grid size-8 place-items-center rounded-md text-stone-500 hover:bg-stone-100 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <div className="space-y-6">
      <PageHeader title="Cardápio" actions={<>
        <div className="space-y-1"><LimitMeter limitKey="max_products" /><LimitMeter limitKey="max_categories" /></div>
        {t.can('products.create') && <><Link to="importar" className="inline-flex items-center gap-2 rounded-control border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50"><FileSpreadsheet className="size-4" />Importar cardápio</Link>
          <Button variant="secondary" onClick={() => setCat({})}>Nova categoria</Button>
          <Button onClick={() => openProduct({ is_active: true, category_id: cats.data?.[0]?.id ?? null })}>Novo produto</Button></>}
      </>} />
      <PreparingNote published={readiness?.published ?? null} />
      {canEdit && !!prods.data?.length && (
        <p className="text-sm text-stone-600">Marque produtos para mudar vários de uma vez. <span className="text-stone-500">Desativar tira da loja
          sem apagar; arraste pela alça ou use as setas para mudar a ordem.{canSoldOut && ' "Esgotou" bloqueia o item só até o fim do dia.'}</span></p>
      )}
      {[...realCats, { id: null, name: 'Sem categoria', description: null, sort_order: 999, is_active: true } as unknown as Category].map((c) => {
        const items = byCat(c.id)
        if (!c.id && !items.length) return null
        const ci = realCats.findIndex((x) => x.id === c.id)
        const allOn = items.length > 0 && items.every((p) => sel.has(p.id))
        return (
          <Card key={c.id ?? 'none'} title={<span className="flex items-center gap-2">
              {canEdit && items.length > 0 && <input type="checkbox" className="size-5 accent-stone-900" checked={allOn}
                aria-label={`Selecionar todos de ${c.name}`} onChange={(e) => toggle(items.map((p) => p.id), e.target.checked)} />}
              {c.name}{!c.is_active && <Badge>oculta</Badge>}</span>}
            actions={c.id && canEdit && <>
              <button type="button" className={arrowCls} aria-label={`Mover categoria ${c.name} para cima`} disabled={ci <= 0 || reordering}
                onClick={() => moveCategory(ci, -1)}><ArrowUp className="size-4" /></button>
              <button type="button" className={arrowCls} aria-label={`Mover categoria ${c.name} para baixo`} disabled={ci >= realCats.length - 1 || reordering}
                onClick={() => moveCategory(ci, 1)}><ArrowDown className="size-4" /></button>
              <Button variant="ghost" aria-label={`Editar categoria ${c.name}`} onClick={() => setCat(c)}><Pencil className="size-4" /></Button>
              {t.can('products.delete') && <Button variant="ghost" aria-label={`Excluir categoria ${c.name}`} onClick={() => delCat(c)}><Trash2 className="size-4" /></Button>}</>}>
            {!items.length ? <p className="text-sm text-stone-500">Nenhum produto nesta categoria.</p> : (
              <SortableList className="divide-y divide-stone-100" items={items} getId={(p) => p.id} itemName={(p) => p.name}
                disabled={!canEdit || reordering} onReorder={(next) => reorderProducts(c.id, next)}
                itemProps={(p) => ({ className: `-mx-2 flex items-center gap-2 rounded-control px-2 py-2.5 sm:gap-3 ${sel.has(p.id) ? 'bg-warning-50' : ''}` })}>
                {(p, i, drag) => (<>
                    {/* no celular a alça fica em cima da caixa de seleção: a linha não perde largura para o nome do produto */}
                    {canEdit && <span className="-ml-1 flex shrink-0 flex-col items-center sm:flex-row sm:gap-3">
                      {items.length > 1 && drag.handle({ label: `Arrastar ${p.name} para mudar a ordem` })}
                      <input type="checkbox" className="size-5 shrink-0 accent-stone-900" checked={sel.has(p.id)}
                        aria-label={`Selecionar ${p.name}`} onChange={(e) => toggle([p.id], e.target.checked)} /></span>}
                    {p.image_path ? <img src={publicAssetUrl(p.image_path)!} alt="" className={`hidden size-12 shrink-0 rounded-control object-cover min-[400px]:block ${p.is_active ? '' : 'opacity-50 grayscale'}`} />
                      : <div className="hidden size-12 shrink-0 rounded-control bg-stone-100 min-[400px]:block" />}
                    <div className="min-w-0 flex-1"><p className={`line-clamp-2 break-words font-medium leading-snug ${p.is_active ? 'text-ink' : 'text-stone-500'}`}>{p.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-stone-500"><span className={`tabular text-sm font-medium sm:hidden ${p.is_active ? 'text-stone-800' : 'text-stone-500'}`}>{money(p.price)}</span>
                        {!p.is_active && <Badge>inativo</Badge>}{p.is_featured && <Badge tone="orange">destaque</Badge>}
                        <span className="hidden truncate sm:inline">{p.description}</span></p></div>
                    <span className={`tabular hidden shrink-0 text-sm font-medium sm:inline ${p.is_active ? '' : 'text-stone-500'}`}>{money(p.price)}</span>
                    {canSoldOut && p.is_active && <SoldOutToggle kind="product" id={p.id} name={p.name} until={p.sold_out_until} onDone={prods.reload} className="shrink-0" />}
                    {canEdit && <span className="flex shrink-0 flex-col">
                      <button type="button" className={arrowCls} aria-label={`Mover ${p.name} para cima`} disabled={i === 0 || reordering}
                        onClick={() => moveProduct(c.id, items, i, -1)}><ArrowUp className="size-4" /></button>
                      <button type="button" className={arrowCls} aria-label={`Mover ${p.name} para baixo`} disabled={i === items.length - 1 || reordering}
                        onClick={() => moveProduct(c.id, items, i, 1)}><ArrowDown className="size-4" /></button></span>}
                    {canEdit && <Button variant="ghost" className="shrink-0 px-2" aria-label={`Editar ${p.name}`} onClick={() => openProduct(p)}><Pencil className="size-4" /></Button>}
                    {t.can('products.delete') && <Button variant="ghost" className="shrink-0 px-2" aria-label={`Excluir ${p.name}`} onClick={() => delProduct(p)}><Trash2 className="size-4" /></Button>}
                </>)}
              </SortableList>
            )}
          </Card>
        )
      })}
      {canEdit && sel.size > 0 && (
        <div role="toolbar" aria-label="Ações em massa" className="sticky bottom-[calc(var(--panel-bottom,0px)+0.75rem)] z-20 rounded-sheet border border-line bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-semibold" aria-live="polite">{sel.size} selecionado(s)</p>
            <button type="button" className="-my-2 flex min-h-10 items-center gap-1 text-sm text-stone-600 hover:text-ink" onClick={() => setSel(new Set())}>
              <X className="size-3.5" />Limpar seleção</button>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap [&>button]:px-2 sm:[&>button]:px-3.5">
            <Button variant="secondary" disabled={busy} onClick={() => bulk('activate')}>Ativar</Button>
            <Button variant="secondary" disabled={busy} onClick={() => bulk('deactivate')}>Desativar</Button>
            <Button variant="secondary" disabled={busy} onClick={() => bulk('feature')}>Destacar</Button>
            <Button variant="secondary" disabled={busy} onClick={() => bulk('unfeature')}>Tirar destaque</Button>
            <Button variant="secondary" disabled={busy} onClick={() => { setMoveTo(''); setBulkModal('move') }}>Mover…</Button>
            <Button variant="secondary" disabled={busy} onClick={openPrice}>Ajustar preço…</Button>
          </div>
          {busy && <p role="status" className="mt-2 flex items-center gap-2 text-xs text-stone-600"><Loader2 className="size-3.5 animate-spin" aria-hidden />Aplicando…</p>}
          <p className="mt-2 hidden text-xs text-stone-500 sm:block">Desativar tira da loja sem apagar: pedidos antigos ficam como estão e dá para reativar depois.</p>
        </div>
      )}
      {!cats.data?.length && !prods.data?.length && <Empty title="Seu cardápio está vazio">Crie uma categoria e cadastre seus produtos.</Empty>}

      {cat && (
        <Modal open onClose={() => setCat(null)} title={cat.id ? 'Editar categoria' : 'Nova categoria'} footer={<Button onClick={saveCat}>Salvar</Button>}>
          <Field label="Nome"><Input value={cat.name ?? ''} onChange={(e) => setCat((cur) => ({ ...cur, name: e.target.value }))} /></Field>
          <Field label="Descrição"><Input value={cat.description ?? ''} onChange={(e) => setCat((cur) => ({ ...cur, description: e.target.value }))} /></Field>
          <Checkbox label="Visível na loja" checked={cat.is_active ?? true} onChange={(v) => setCat((cur) => ({ ...cur, is_active: v }))} />
        </Modal>
      )}
      {prod && (
        <Modal open wide onClose={closeProduct} title={prod.id ? 'Editar produto' : 'Novo produto'} footer={<Button onClick={saveProduct} disabled={uploading || groupsState !== 'ready'}>Salvar</Button>}>
          <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
            <div className="space-y-3">
              <Field label="Nome"><Input value={prod.name ?? ''} onChange={(e) => setProd((cur) => ({ ...cur, name: e.target.value }))} /></Field>
              <Field label="Descrição"><Textarea value={prod.description ?? ''} onChange={(e) => setProd((cur) => ({ ...cur, description: e.target.value }))} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Preço (R$)"><Input type="number" step="0.01" min="0" value={prod.price ?? ''} onChange={(e) => setProd((cur) => ({ ...cur, price: Number(e.target.value) }))} /></Field>
                <Field label="Categoria"><Select value={prod.category_id ?? ''} onChange={(e) => setProd((cur) => ({ ...cur, category_id: e.target.value || null }))}>
                  <option value="">Sem categoria</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
              </div>
              <div className="flex flex-wrap gap-4">
                <Checkbox label="Ativo" checked={prod.is_active ?? true} onChange={(v) => setProd((cur) => ({ ...cur, is_active: v }))} />
                <Checkbox label="Destaque" checked={prod.is_featured ?? false} onChange={(v) => setProd((cur) => ({ ...cur, is_featured: v }))} />
                {t.hasFeature('inventory_management') && <Checkbox label="Controlar estoque" checked={prod.track_stock ?? false} onChange={(v) => setProd((cur) => ({ ...cur, track_stock: v }))} />}
              </div>
            </div>
            <label className="flex aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-card border border-dashed border-stone-300 text-xs text-stone-500">
              {uploading ? <><Loader2 className="size-6 animate-spin" />Enviando…</>
                : prod.image_path ? <img src={publicAssetUrl(prod.image_path)!} alt="" className="size-full object-cover" /> : <><ImagePlus className="size-6" />Adicionar foto</>}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(e) => onImage(e.currentTarget)} />
            </label>
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Adicionais e tamanhos</h3>
              <span className="flex gap-1">
                <Button variant="ghost" disabled={groupsState !== 'ready' || groups.some((g) => g.name.trim().toLowerCase() === SIZE_PRESET.name.toLowerCase())}
                  onClick={() => setGroups((gs) => [{ key: newKey(), name: SIZE_PRESET.name, min_select: SIZE_PRESET.min_select, max_select: SIZE_PRESET.max_select,
                    product_addons: SIZE_PRESET.options.map((name) => ({ ...emptyAddon(), name })) }, ...gs])}><Ruler className="size-4" />Tamanhos</Button>
                <Button variant="ghost" disabled={groupsState !== 'ready'} onClick={() => setGroups((gs) => [...gs, { key: newKey(), name: '', min_select: 0, max_select: 1, product_addons: [emptyAddon()] }])}><Plus className="size-4" />Grupo</Button>
              </span></div>
            {groups.some((g) => g.name === SIZE_PRESET.name) && <p className="mt-1 text-xs text-stone-500">Tamanhos: o cliente escolhe 1. O preço de cada tamanho é somado ao preço do produto (ex.: produto R$ 30,00 e Grande + R$ 10,00 = R$ 40,00). Renomeie ou remova as opções como quiser.</p>}
            {groupsState === 'loading' && <p role="status" className="mt-2 flex items-center gap-2 text-sm text-stone-500"><Loader2 className="size-4 animate-spin" />Carregando adicionais…</p>}
            {groupsState === 'error' && <p role="alert" className="mt-2 rounded-control bg-danger-50 p-2 text-sm text-danger-700">Não foi possível carregar os adicionais deste produto. Feche e abra de novo para editar.</p>}
            {groupError && <p role="alert" className="mt-2 rounded-control bg-danger-50 p-2 text-sm text-danger-700">{groupError}</p>}
            {groups.map((g, gi) => (
              <div key={g.key ?? gi} className="mt-2 space-y-2 rounded-control border border-line p-3">
                <div className="grid grid-cols-[1fr_80px_80px_auto] items-end gap-2">
                  <Field label="Grupo"><Input value={g.name} placeholder="Ex.: Borda" onChange={(e) => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, name: e.target.value } : x))} /></Field>
                  <Field label="Mín."><Input type="number" min={0} value={g.min_select} onChange={(e) => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, min_select: Number(e.target.value) } : x))} /></Field>
                  <Field label="Máx."><Input type="number" min={1} value={g.max_select} onChange={(e) => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, max_select: Number(e.target.value) } : x))} /></Field>
                  <Button variant="ghost" aria-label="Remover grupo" onClick={() => setGroups((gs) => gs.filter((_, i) => i !== gi))}><Trash2 className="size-4" /></Button>
                </div>
                {g.product_addons.map((a, ai) => (
                  <div key={a.key ?? ai} className="grid grid-cols-[1fr_110px_auto] gap-2">
                    <Input aria-label="Nome do adicional" value={a.name} placeholder="Opção" onChange={(e) => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, product_addons: x.product_addons.map((y, j) => j === ai ? { ...y, name: e.target.value } : y) } : x))} />
                    <Input aria-label="Preço do adicional" type="number" step="0.01" value={a.price} onChange={(e) => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, product_addons: x.product_addons.map((y, j) => j === ai ? { ...y, price: Number(e.target.value) } : y) } : x))} />
                    <Button variant="ghost" aria-label="Remover opção" onClick={() => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, product_addons: x.product_addons.filter((_, j) => j !== ai) } : x))}><Trash2 className="size-4" /></Button>
                  </div>
                ))}
                <Button variant="ghost" onClick={() => setGroups((gs) => gs.map((x, i) => i === gi ? { ...x, product_addons: [...x.product_addons, emptyAddon()] } : x))}><Plus className="size-4" />Opção</Button>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {bulkModal === 'move' && (
        <Modal open onClose={() => setBulkModal(null)} title={`Mover ${sel.size} produto(s)`}
          footer={<Button disabled={busy} onClick={() => bulk('move', { category_id: moveTo || null })}>Mover</Button>}>
          <Field label="Para a categoria"><Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">Sem categoria</option>{realCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <p className="text-xs text-stone-500">Os produtos vão para o fim da categoria escolhida.</p>
        </Modal>
      )}
      {bulkModal === 'price' && (
        <Modal open onClose={() => setBulkModal(null)} title={`Ajustar preço de ${sel.size} produto(s)`}
          footer={<><Button variant="secondary" disabled={busy} onClick={previewPrice}>Ver prévia</Button>
            <Button disabled={busy || !preview} onClick={applyPrice}>Aplicar novos preços</Button></>}>
          <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-3">
            <Field label="Ajuste"><Select value={priceKind} onChange={(e) => { setPriceKind(e.target.value as PriceKind); setPreview(null) }}>
              {PRICE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select></Field>
            <Field label={PRICE_KINDS.find((k) => k.key === priceKind)!.unit === '%' ? 'Percentual' : 'Valor (R$)'}>
              <Input inputMode="decimal" value={priceVal} onChange={(e) => { setPriceVal(e.target.value); setPreview(null) }} /></Field>
          </div>
          {!preview ? <p className="text-xs text-stone-500">Veja a prévia antes de aplicar. Os valores são arredondados para centavos. Pedidos já feitos mantêm o preço da época.</p> : (
            <div className="max-h-72 overflow-auto rounded-control border border-line">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-stone-50 text-left text-xs text-stone-500"><tr><th className="p-2">Produto</th><th className="p-2 text-right">Hoje</th><th className="p-2 text-right">Novo</th><th className="p-2 text-right"><span className="sr-only">Diferença</span></th></tr></thead>
                <tbody className="divide-y divide-stone-100">{preview.items.map((it) => (
                  <tr key={it.id}><td className="p-2">{it.name}</td><td className="tabular p-2 text-right text-stone-500">{money(it.price)}</td>
                    <td className="tabular p-2 text-right font-medium">{money(it.new_price)}</td>
                    <td className={`tabular p-2 text-right text-xs ${it.new_price > it.price ? 'text-success-700' : it.new_price < it.price ? 'text-danger-700' : 'text-stone-500'}`}>
                      {it.new_price === it.price ? '=' : `${it.new_price > it.price ? '+' : '−'}${money(Math.abs(it.new_price - it.price))}`}</td></tr>))}</tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
