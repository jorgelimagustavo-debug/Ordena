import { useRef, useState } from 'react'
import { ImagePlus, Loader2, Plus, Trash2 } from 'lucide-react'
import { publicAssetUrl, supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { Badge, Button, Card, Checkbox, confirmAction, Empty, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from '@/components/ui'
import { FeatureGate, LimitMeter, useAction } from '@/components/gates'

interface Category { id: string; name: string; description: string | null; sort_order: number; is_active: boolean }
interface Addon { id?: string; key?: string; name: string; price: number; is_active: boolean }
interface Group { id?: string; key?: string; name: string; min_select: number; max_select: number; product_addons: Addon[] }

// Chave estável para linhas editáveis: o índice mudaria ao remover uma linha e remontaria os campos seguintes.
let keySeq = 0
const newKey = () => `k${++keySeq}`
const withKeys = (gs: Group[]): Group[] => gs.map((g) => ({ ...g, key: g.key ?? g.id ?? newKey(), product_addons: g.product_addons.map((a) => ({ ...a, key: a.key ?? a.id ?? newKey() })) }))
const emptyAddon = (): Addon => ({ key: newKey(), name: '', price: 0, is_active: true })
interface Product { id: string; category_id: string | null; name: string; description: string | null; price: number; image_path: string | null
  is_active: boolean; is_featured: boolean; sort_order: number; track_stock: boolean; product_addon_groups?: Group[] }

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
  const [uploading, setUploading] = useState(false)
  // identifica o formulário aberto: um envio que termina depois de fechar/trocar de produto é ignorado
  const formSeq = useRef(0)
  const canEdit = t.can('products.edit')

  async function saveCat() {
    if (!cat?.name) return
    const payload = { tenant_id: tid, name: cat.name, description: cat.description ?? null, sort_order: cat.sort_order ?? 0, is_active: cat.is_active ?? true }
    const r = await run(() => cat.id ? supabase.from('categories').update(payload).eq('id', cat.id).select() : supabase.from('categories').insert(payload).select(), 'Categoria salva')
    if (r) { setCat(null); cats.reload(); t.reload() }
  }
  async function delCat(c: Category) {
    if (!confirmAction(`Excluir a categoria "${c.name}"? Os produtos ficarão sem categoria.`)) return
    await run(() => supabase.from('categories').delete().eq('id', c.id), 'Categoria excluída'); cats.reload(); prods.reload(); t.reload()
  }
  async function openProduct(p: Partial<Product>) {
    const seq = ++formSeq.current
    setProd(p); setUploading(false)
    if (p.id) {
      const { data } = await supabase.from('product_addon_groups').select('id, name, min_select, max_select, product_addons(id, name, price, is_active)').eq('product_id', p.id).order('sort_order')
      if (seq === formSeq.current) setGroups(withKeys((data ?? []) as Group[]))
    } else setGroups([])
  }
  function closeProduct() { formSeq.current++; setProd(null); setUploading(false) }
  async function saveProduct() {
    if (!prod?.name) return
    const payload = { tenant_id: tid, name: prod.name, description: prod.description ?? null, price: Number(prod.price ?? 0), category_id: prod.category_id || null,
      image_path: prod.image_path ?? null, is_active: prod.is_active ?? true, is_featured: prod.is_featured ?? false, sort_order: prod.sort_order ?? 0,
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
    if (!confirmAction(`Excluir "${p.name}"? Pedidos antigos continuam com o histórico.`)) return
    await run(() => supabase.from('products').delete().eq('id', p.id), 'Produto excluído'); prods.reload(); t.reload()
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

  if (cats.loading || prods.loading) return <Spinner />
  const byCat = (id: string | null) => (prods.data ?? []).filter((p) => p.category_id === id)

  return (
    <div className="space-y-6">
      <PageHeader title="Cardápio" actions={<>
        <div className="space-y-1"><LimitMeter limitKey="max_products" /><LimitMeter limitKey="max_categories" /></div>
        {t.can('products.create') && <><Button variant="secondary" onClick={() => setCat({})}>Nova categoria</Button>
          <Button onClick={() => openProduct({ is_active: true, category_id: cats.data?.[0]?.id ?? null })}>Novo produto</Button></>}
      </>} />
      {[...(cats.data ?? []), { id: null, name: 'Sem categoria', description: null, sort_order: 999, is_active: true } as unknown as Category].map((c) => {
        const items = byCat(c.id)
        if (!c.id && !items.length) return null
        return (
          <Card key={c.id ?? 'none'} title={<span className="flex items-center gap-2">{c.name}{!c.is_active && <Badge>oculta</Badge>}</span>}
            actions={c.id && canEdit && <><Button variant="ghost" onClick={() => setCat(c)}>Editar</Button>
              {t.can('products.delete') && <Button variant="ghost" aria-label="Excluir categoria" onClick={() => delCat(c)}><Trash2 className="size-4" /></Button>}</>}>
            {!items.length ? <p className="text-sm text-stone-500">Nenhum produto nesta categoria.</p> : (
              <ul className="divide-y divide-stone-100">
                {items.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2.5">
                    {p.image_path ? <img src={publicAssetUrl(p.image_path)!} alt="" className="size-12 rounded-lg object-cover" /> : <div className="size-12 rounded-lg bg-stone-100" />}
                    <div className="min-w-0 flex-1"><p className="truncate font-medium">{p.name} {!p.is_active && <Badge>inativo</Badge>} {p.is_featured && <Badge tone="orange">destaque</Badge>}</p>
                      <p className="truncate text-xs text-stone-500">{p.description}</p></div>
                    <span className="tabular text-sm">{money(p.price)}</span>
                    {canEdit && <Button variant="ghost" onClick={() => openProduct(p)}>Editar</Button>}
                    {t.can('products.delete') && <Button variant="ghost" aria-label={`Excluir ${p.name}`} onClick={() => delProduct(p)}><Trash2 className="size-4" /></Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )
      })}
      {!cats.data?.length && !prods.data?.length && <Empty title="Seu cardápio está vazio">Crie uma categoria e cadastre seus produtos.</Empty>}

      {cat && (
        <Modal open onClose={() => setCat(null)} title={cat.id ? 'Editar categoria' : 'Nova categoria'} footer={<Button onClick={saveCat}>Salvar</Button>}>
          <Field label="Nome"><Input value={cat.name ?? ''} onChange={(e) => setCat((cur) => ({ ...cur, name: e.target.value }))} /></Field>
          <Field label="Descrição"><Input value={cat.description ?? ''} onChange={(e) => setCat((cur) => ({ ...cur, description: e.target.value }))} /></Field>
          <Field label="Ordem"><Input type="number" value={cat.sort_order ?? 0} onChange={(e) => setCat((cur) => ({ ...cur, sort_order: Number(e.target.value) }))} /></Field>
          <Checkbox label="Visível na loja" checked={cat.is_active ?? true} onChange={(v) => setCat((cur) => ({ ...cur, is_active: v }))} />
        </Modal>
      )}
      {prod && (
        <Modal open wide onClose={closeProduct} title={prod.id ? 'Editar produto' : 'Novo produto'} footer={<Button onClick={saveProduct} disabled={uploading}>Salvar</Button>}>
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
            <label className="flex aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-stone-300 text-xs text-stone-500">
              {uploading ? <><Loader2 className="size-6 animate-spin" />Enviando…</>
                : prod.image_path ? <img src={publicAssetUrl(prod.image_path)!} alt="" className="size-full object-cover" /> : <><ImagePlus className="size-6" />Adicionar foto</>}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(e) => onImage(e.currentTarget)} />
            </label>
          </div>
          <div>
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Adicionais</h3>
              <Button variant="ghost" onClick={() => setGroups((gs) => [...gs, { key: newKey(), name: '', min_select: 0, max_select: 1, product_addons: [emptyAddon()] }])}><Plus className="size-4" />Grupo</Button></div>
            {groups.map((g, gi) => (
              <div key={g.key ?? gi} className="mt-2 space-y-2 rounded-lg border border-stone-200 p-3">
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
    </div>
  )
}
