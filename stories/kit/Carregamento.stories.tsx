import type { Meta, StoryObj } from '@storybook/react-vite'
import { ClipboardList } from 'lucide-react'
import { Button, Empty, LoadError, PageSkeleton, Skeleton, SkeletonList, Spinner } from '@/components/ui'

/** Carregamento, vazio e erro: Spinner, Skeleton, SkeletonList, PageSkeleton, Empty e LoadError. */
const meta = { title: 'Kit de UI/Carregamento, vazio e erro', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Indicador: Story = { name: 'Spinner', render: () => <Spinner label="Carregando pedidos…" /> }
export const Esqueleto: Story = { name: 'Skeleton', render: () => <div className="grid max-w-sm gap-2"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-4" /><Skeleton className="h-4 w-3/4" /></div> }
export const EsqueletoLista: Story = { name: 'SkeletonList', render: () => <div className="max-w-xl"><SkeletonList rows={4} label="Carregando produtos" /></div> }
export const EsqueletoPagina: Story = { name: 'PageSkeleton', render: () => <PageSkeleton label="Carregando painel" stats={3} rows={4} /> }
export const Vazio: Story = {
  name: 'Empty',
  render: () => <Empty icon={ClipboardList} title="Nenhum pedido ainda" action={<Button variant="secondary">Compartilhar o link da loja</Button>}>Os pedidos aparecem aqui assim que chegarem.</Empty>,
}
export const Erro: Story = { name: 'LoadError', render: () => <LoadError message="Verifique sua conexão." onRetry={() => {}} /> }
