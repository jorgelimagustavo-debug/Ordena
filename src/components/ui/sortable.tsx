import { useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors,
  type Announcements, type DragEndEvent, type Modifier, type UniqueIdentifier,
} from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DRAG_ROLE } from '@/components/ui/drag-role'

/*
 * Lista reordenável por arraste (Camada 3, dnd kit), no padrão das peças de src/components/ui.
 * - Arrasta só pela alça (GripVertical): o resto da linha continua clicável e, no celular, a rolagem da tela
 *   não muda — só a alça tem `touch-action: none`.
 * - Mouse, caneta e toque pelo PointerSensor (começa depois de 4 px, então um toque na alça não arrasta).
 * - Teclado: foco na alça, Espaço/Enter pega, ↑/↓ movem, Espaço/Enter soltam, Esc cancela. Anúncios em português.
 * - As setas "Mover … para cima/baixo" das telas continuam: são o caminho de um passo e o que os testes usam.
 * Este módulo só é importado por telas carregadas sob demanda (Cardápio, Despacho): o dnd kit não entra na vitrine.
 */

export { DRAG_ROLE, isDragHandleActive } from '@/components/ui/drag-role'

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

export const instructions =
  'Para mudar a ordem, pressione Espaço ou Enter para pegar o item, use as setas para cima e para baixo para mover e Espaço ou Enter para soltar. Esc cancela.'

export function sortAnnouncements(name: (id: UniqueIdentifier) => string, indexOf: (id: UniqueIdentifier) => number, total: () => number): Announcements {
  const pos = (id: UniqueIdentifier) => `posição ${indexOf(id) + 1} de ${total()}`
  return {
    onDragStart: ({ active }) => `Você pegou ${name(active.id)}, na ${pos(active.id)}.`,
    onDragOver: ({ active, over }) => over ? `${name(active.id)} vai para a ${pos(over.id)}.` : `${name(active.id)} está fora da lista.`,
    onDragEnd: ({ active, over }) => over ? `${name(active.id)} ficou na ${pos(over.id)}.` : `${name(active.id)} voltou para o lugar.`,
    onDragCancel: ({ active }) => `Movimento cancelado. ${name(active.id)} voltou para a ${pos(active.id)}.`,
  }
}

/** Novo array depois de soltar `activeId` sobre `overId` (null quando nada muda). */
export function reorderById<T>(items: T[], getId: (item: T) => string, activeId: UniqueIdentifier, overId: UniqueIdentifier | undefined | null) {
  if (overId == null || activeId === overId) return null
  const from = items.findIndex((x) => getId(x) === activeId)
  const to = items.findIndex((x) => getId(x) === overId)
  if (from < 0 || to < 0) return null
  return { next: arrayMove(items, from, to), from, to }
}

export interface DragHandleProps { label: string; disabled?: boolean; className?: string }
type ItemRender = { handle: (p: DragHandleProps) => ReactNode; dragging: boolean }

export interface SortableListProps<T> {
  items: T[]
  getId: (item: T) => string
  /** Nome falado nos anúncios ("Calabresa", "pedido #12"). */
  itemName: (item: T) => string
  onReorder: (next: T[], move: { from: number; to: number }) => void
  disabled?: boolean
  as?: 'ul' | 'ol'
  className?: string
  /** Nome da lista (aria-label do <ul>/<ol>). */
  label?: string
  /** Atributos de cada <li> (classe, aria-label…). */
  itemProps?: (item: T, index: number) => HTMLAttributes<HTMLLIElement>
  children: (item: T, index: number, drag: ItemRender) => ReactNode
}

export function SortableList<T>({ items, getId, itemName, onReorder, disabled, as: Tag = 'ul', className, label, itemProps, children }: SortableListProps<T>) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // anúncios dentro da própria lista: num diálogo do Radix o resto da página fica fora da árvore de acessibilidade
  const [host, setHost] = useState<HTMLElement | null>(null)
  const ids = items.map(getId)
  const byId = (id: UniqueIdentifier) => items.find((x) => getId(x) === id)
  const name = (id: UniqueIdentifier) => { const it = byId(id); return it ? itemName(it) : 'item' }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const r = reorderById(items, getId, active.id, over?.id)
    if (r) onReorder(r.next, { from: r.from, to: r.to })
  }
  return (
    <div ref={setHost} className="contents">
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={onDragEnd}
        accessibility={{ container: host ?? undefined, screenReaderInstructions: { draggable: instructions },
          announcements: sortAnnouncements(name, (id) => ids.indexOf(String(id)), () => ids.length) }}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
          <Tag className={className} aria-label={label}>
            {items.map((item, i) => (
              <SortableRow key={getId(item)} id={getId(item)} disabled={disabled} liProps={itemProps?.(item, i)}>
                {(drag) => children(item, i, drag)}
              </SortableRow>
            ))}
          </Tag>
        </SortableContext>
      </DndContext>
    </div>
  )
}

function SortableRow({ id, disabled, liProps, children }:
  { id: string; disabled?: boolean; liProps?: HTMLAttributes<HTMLLIElement>; children: (drag: ItemRender) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
  const style: CSSProperties = { ...liProps?.style, transform: CSS.Translate.toString(transform), transition }
  const handle = ({ label, disabled: off, className }: DragHandleProps) => (
    <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-roledescription={DRAG_ROLE} aria-label={label}
      disabled={disabled || off}
      className={cn('inline-flex h-8 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-stone-500 transition-colors duration-150',
        'hover:bg-stone-100 hover:text-ink active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:h-11',
        isDragging && 'cursor-grabbing bg-stone-100 text-ink', className)}>
      <GripVertical className="size-4" aria-hidden />
    </button>
  )
  return (
    <li ref={setNodeRef} {...liProps} style={style} data-dragging={isDragging || undefined}
      className={cn(liProps?.className, isDragging && 'relative z-10 bg-white shadow-e2 ring-1 ring-line')}>
      {children({ handle, dragging: isDragging })}
    </li>
  )
}
