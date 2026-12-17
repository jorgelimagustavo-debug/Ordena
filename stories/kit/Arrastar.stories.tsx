import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { Badge, Button, IconButton, Modal, useToast } from '@/components/ui'
import { SortableList } from '@/components/ui/sortable'
import { money } from '@/lib/format'

/**
 * Camada 3: listas reordenáveis com dnd kit (`src/components/ui/sortable.tsx`), usadas no Cardápio (produtos de uma
 * categoria) e no Despacho (revisão da saída e paradas em montagem). Dados de exemplo, nada é gravado.
 * - Mouse e toque: segure a alça (⋮⋮) e arraste. Só a alça segura o dedo; deslizar no resto da linha rola a tela.
 * - Teclado: Tab até a alça, Espaço/Enter pega, ↑/↓ movem, Espaço/Enter soltam, Esc cancela (dentro de um modal, o Esc
 *   cancela só o arraste). Cada passo é anunciado em português para leitores de tela.
 * - As setas continuam ao lado: um passo por clique, sem precisar arrastar.
 */
const meta = { title: 'Kit de UI/Arrastar (dnd kit)', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

interface Produto { id: string; name: string; price: number }
const PIZZAS: Produto[] = [
  { id: 'p1', name: 'Calabresa (exemplo)', price: 40 }, { id: 'p2', name: 'Margherita (exemplo)', price: 45.5 },
  { id: 'p3', name: 'Portuguesa (exemplo)', price: 47.9 }, { id: 'p4', name: 'Quatro queijos (exemplo)', price: 52 },
]
const swap = <T,>(xs: T[], i: number, j: number) => { const n = [...xs]; [n[i], n[j]] = [n[j], n[i]]; return n }
const arrowCls = 'grid size-8 place-items-center rounded-control text-stone-500 hover:bg-stone-100 hover:text-ink disabled:opacity-30 pointer-coarse:size-11'

function Ordem({ itens }: { itens: string[] }) {
  return <p className="mt-3 text-xs text-stone-500" data-testid="ordem">Ordem: {itens.join(' › ')}</p>
}

function Produtos({ disabled = false, falha = false }: { disabled?: boolean; falha?: boolean }) {
  const [items, setItems] = useState(PIZZAS)
  const toast = useToast()
  const save = (next: Produto[]) => {
    const prev = items
    setItems(next) // aparece na hora, como na tela do Cardápio
    if (falha) setTimeout(() => { setItems(prev); toast('Não foi possível salvar a ordem (exemplo). A ordem anterior voltou.', 'error') }, 600)
  }
  return (
    <div className="max-w-xl rounded-card border border-line bg-white p-4">
      <h3 className="mb-2 font-semibold">Pizzas</h3>
      <SortableList className="divide-y divide-stone-100" items={items} getId={(p) => p.id} itemName={(p) => p.name} disabled={disabled}
        onReorder={save} itemProps={() => ({ className: '-mx-2 flex items-center gap-2 rounded-control px-2 py-2.5 sm:gap-3' })}>
        {(p, i, drag) => (<>
          {drag.handle({ label: `Arrastar ${p.name} para mudar a ordem`, className: '-ml-1' })}
          <p className="min-w-0 flex-1 font-medium">{p.name}</p>
          <span className="tabular text-sm font-medium">{money(p.price)}</span>
          <span className="flex shrink-0 flex-col">
            <button type="button" className={arrowCls} aria-label={`Mover ${p.name} para cima`} disabled={disabled || i === 0} onClick={() => save(swap(items, i, i - 1))}><ArrowUp className="size-4" /></button>
            <button type="button" className={arrowCls} aria-label={`Mover ${p.name} para baixo`} disabled={disabled || i === items.length - 1} onClick={() => save(swap(items, i, i + 1))}><ArrowDown className="size-4" /></button>
          </span>
        </>)}
      </SortableList>
      <Ordem itens={items.map((p) => p.name)} />
    </div>
  )
}

export const ProdutosDaCategoria: Story = { name: 'Produtos de uma categoria (Cardápio)', render: () => <Produtos /> }
export const SemPermissao: Story = { name: 'Desativado (sem permissão de editar)', render: () => <Produtos disabled /> }
export const ErroAoGravar: Story = { name: 'Erro ao gravar (a ordem volta)', render: () => <Produtos falha /> }

interface Parada { id: string; number: number; customer: string; address: string }
const PARADAS: Parada[] = [
  { id: 's1', number: 101, customer: 'Cliente A (exemplo)', address: 'Rua das Flores, 10 · Centro' },
  { id: 's2', number: 102, customer: 'Cliente B (exemplo)', address: 'Av. Brasil, 200 · Centro' },
  { id: 's3', number: 103, customer: 'Cliente C (exemplo)', address: 'Rua XV, 35 · Centro' },
]

function Paradas() {
  const [stops, setStops] = useState(PARADAS)
  return (
    <section aria-label="LOTE-0001 de Entregador (exemplo)" className="max-w-2xl rounded-card border border-line bg-white p-4">
      <header className="flex items-center gap-2"><h3 className="flex-1 font-semibold"><span className="tabular">LOTE-0001</span> · Entregador (exemplo)</h3><Badge tone="amber">Em montagem</Badge></header>
      <SortableList as="ol" className="mt-3 divide-y divide-stone-100" items={stops} getId={(x) => x.id} itemName={(x) => `pedido #${x.number}`}
        onReorder={setStops} itemProps={(x, i) => ({ 'aria-label': `Parada ${i + 1}: pedido #${x.number}`, className: 'flex flex-wrap items-center gap-2 py-2 text-sm' })}>
        {(x, i, drag) => (<>
          {stops.length > 1 && drag.handle({ label: `Arrastar o pedido #${x.number} para mudar a ordem` })}
          <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{i + 1}</span>
          <span className="min-w-36 flex-1"><span className="font-semibold tabular">#{x.number}</span> · {x.customer}<span className="block text-xs text-stone-500">{x.address}</span></span>
          <span className="flex">
            <IconButton label={`Subir o pedido #${x.number}`} icon={ArrowUp} disabled={i === 0} onClick={() => setStops(swap(stops, i, i - 1))} />
            <IconButton label={`Descer o pedido #${x.number}`} icon={ArrowDown} disabled={i === stops.length - 1} onClick={() => setStops(swap(stops, i, i + 1))} />
            <IconButton label={`Tirar o pedido #${x.number} da saída`} icon={X} onClick={() => setStops(stops.filter((s) => s.id !== x.id))} />
          </span>
        </>)}
      </SortableList>
      <Ordem itens={stops.map((x) => `#${x.number}`)} />
    </section>
  )
}

export const ParadasDaSaida: Story = { name: 'Paradas de uma saída (Despacho)', render: () => <Paradas /> }

function Revisao() {
  const [open, setOpen] = useState(false)
  const [stops, setStops] = useState(PARADAS)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Revisar saída (3)</Button>
      <Ordem itens={stops.map((x) => `#${x.number}`)} />
      <Modal open={open} onClose={() => setOpen(false)} title="Revisar saída" footer={<Button onClick={() => setOpen(false)}>Criar saída</Button>}>
        <SortableList as="ol" className="divide-y divide-stone-100 rounded-card border border-line" label="Ordem das paradas" items={stops}
          getId={(x) => x.id} itemName={(x) => `pedido #${x.number}`} onReorder={setStops}
          itemProps={() => ({ className: 'flex flex-wrap items-center gap-2 px-3 py-2 text-sm' })}>
          {(x, i, drag) => (<>
            {drag.handle({ label: `Arrastar o pedido #${x.number} para mudar a ordem` })}
            <span className="grid size-7 place-items-center rounded-full bg-stone-100 text-xs font-bold tabular">{i + 1}</span>
            <span className="min-w-36 flex-1"><span className="font-semibold tabular">#{x.number}</span> · {x.customer}</span>
          </>)}
        </SortableList>
      </Modal>
    </>
  )
}

export const RevisaoNoModal: Story = { name: 'Dentro de um modal (revisão da saída)', render: () => <Revisao /> }
