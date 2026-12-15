import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Copy, Pencil, Printer, Trash2 } from 'lucide-react'
import { Menu, SegmentedControl, useToast } from '@/components/ui'

/** Menu (é o "dropdown" do kit: menu de ações com teclado e foco) e SegmentedControl. */
const meta = { title: 'Kit de UI/Menus e seleção', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function MenuDemo() {
  const toast = useToast()
  return (
    <div className="flex justify-between gap-6 max-w-md">
      <Menu label="Ações do pedido #101" align="start" items={[
        { label: 'Editar', icon: Pencil, onSelect: () => toast('Editar', 'info') },
        { label: 'Duplicar', icon: Copy, onSelect: () => toast('Duplicar', 'info') },
        { label: 'Imprimir', icon: Printer, onSelect: () => toast('Imprimir', 'info'), disabled: true },
        { label: 'Excluir', icon: Trash2, onSelect: () => toast('Excluir', 'info'), danger: true },
      ]} />
      <Menu label="Mais opções" items={[{ label: 'Ver histórico', onSelect: () => toast('Histórico', 'info') }]} />
    </div>
  )
}
export const MenuDeAcoes: Story = { name: 'Menu (dropdown)', render: () => <MenuDemo /> }

function SegDemo() {
  const [v, setV] = useState<'hoje' | 'semana' | 'mes'>('hoje')
  return <SegmentedControl label="Período" value={v} onChange={setV} options={[{ value: 'hoje', label: 'Hoje' }, { value: 'semana', label: 'Semana' }, { value: 'mes', label: 'Mês' }]} />
}
export const Segmentado: Story = { name: 'SegmentedControl', render: () => <SegDemo /> }
