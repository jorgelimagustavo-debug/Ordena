import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Bike, ClipboardList, Pencil, Printer, ShoppingBag, Store, type LucideIcon } from 'lucide-react'
import { Badge, Button, Card, IconButton, PageHeader, Stat, Table } from '@/components/ui'
import { pedidosExemplo } from '../exemplos'

/** Superfícies e organização de conteúdo: Card, Badge, Stat, PageHeader e Table. */
const meta = { title: 'Kit de UI/Superfícies', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Cartao: Story = {
  name: 'Card',
  render: () => (
    <div className="grid max-w-xl gap-4">
      <Card title="Horário de funcionamento" actions={<Button variant="secondary">Editar</Button>}>
        <p className="text-sm text-stone-600">Seg. a sex., 18h às 23h (exemplo).</p>
      </Card>
      <Card><p className="text-sm text-stone-600">Card sem título, só conteúdo.</p></Card>
    </div>
  ),
}

const TONS = ['stone', 'green', 'red', 'amber', 'blue', 'violet', 'teal', 'sky', 'orange'] as const
export const Selos: Story = {
  name: 'Badge',
  render: () => (
    <div className="flex flex-wrap gap-2">{TONS.map((t) => <Badge key={t} tone={t}>{t}</Badge>)}</div>
  ),
}

export const Indicadores: Story = {
  name: 'Stat',
  render: () => (
    <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
      <Stat label="Pedidos hoje" value="24" hint="exemplo" />
      <Stat label="Ticket médio" value="R$ 48,30" />
      <Stat label="Em entrega" value="3" hint="2 entregadores" />
    </div>
  ),
}

export const Cabecalho: Story = {
  name: 'PageHeader (cabeçalho de tela)',
  render: () => (
    <PageHeader title="Pedidos" subtitle="Acompanhe e atualize os pedidos do dia (exemplo)."
      actions={<><Button variant="secondary"><Printer className="size-4" aria-hidden />Imprimir</Button><Button>Novo pedido</Button></>} />
  ),
}

export const Tabela: Story = {
  name: 'Table',
  render: () => (
    <Table head={['Pedido', 'Cliente', 'Total', 'Situação', '']}>
      {pedidosExemplo.map((p) => (
        <tr key={p.codigo}>
          <td className="px-3 py-2 font-semibold">{p.codigo}</td>
          <td className="px-3 py-2">{p.cliente}</td>
          <td className="px-3 py-2 tabular">{p.total}</td>
          <td className="px-3 py-2"><Badge tone={p.tom}>{p.status}</Badge></td>
          <td className="px-3 py-2 text-right"><IconButton label={`Editar ${p.codigo}`} icon={Pencil} /></td>
        </tr>
      ))}
    </Table>
  ),
}

function PaginacaoDemo() {
  const [page, setPage] = useState(0)
  const ultima = 2
  return (
    <nav aria-label="Páginas da auditoria" className="flex items-center gap-2">
      <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
      <span className="px-1 text-sm text-stone-500">Página {page + 1}</span>
      <Button variant="secondary" disabled={page === ultima} onClick={() => setPage(page + 1)}>Próxima</Button>
    </nav>
  )
}
/** Não há componente de paginação no kit: a auditoria do MASTER usa este padrão com Button (src/pages/master/Audit.tsx). */
export const Paginacao: Story = { name: 'Paginação (padrão com Button)', render: () => <PaginacaoDemo /> }

const ICONES: [LucideIcon, string][] = [[ShoppingBag, 'Pedidos'], [ClipboardList, 'Comanda'], [Bike, 'Entregas'], [Store, 'Loja'], [Printer, 'Imprimir']]
/** Ícones: lucide-react, em 16 px (size-4) dentro de botões e 20 px (size-5) isolados; decorativos levam aria-hidden. */
export const Icones: Story = {
  name: 'Ícones (lucide-react)',
  render: () => (
    <ul className="flex flex-wrap gap-4 text-sm text-stone-600">
      {ICONES.map(([Icon, l]) => <li key={l} className="flex flex-col items-center gap-1"><Icon className="size-5 text-ink" aria-hidden />{l}</li>)}
    </ul>
  ),
}
