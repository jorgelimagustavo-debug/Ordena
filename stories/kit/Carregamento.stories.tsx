import type { Meta, StoryObj } from '@storybook/react-vite'
import { ClipboardList } from 'lucide-react'
import { Button, Card, Empty, LoadError, PageSkeleton, Skeleton, SkeletonList, Spinner, StaleDataAlert } from '@/components/ui'

/** Carregamento, vazio e erro: Spinner, Skeleton, SkeletonList, PageSkeleton, Empty, LoadError e StaleDataAlert (dados antigos após falha na recarga). */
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
export const Erro: Story = { name: 'LoadError', render: () => <LoadError message="Sem conexão com o servidor." onRetry={() => {}} /> }

/* ── Etapa 4: erro de carga nas telas operacionais ─────────────────────────────────────────────── */

/** Simula uma recarga que demora: o botão "Tentar de novo" fica carregando até a promessa terminar. */
const recargaLenta = () => new Promise<void>((r) => setTimeout(r, 1500))

export const ErroComRecarga: Story = {
  name: 'LoadError — tentar de novo (recarga em andamento)',
  render: () => <LoadError title="Não foi possível carregar os pedidos" message="Sem conexão com o servidor." onRetry={recargaLenta} />,
}
export const ErroTempoLimite: Story = {
  name: 'LoadError — tempo limite da consulta',
  render: () => <LoadError title="Não foi possível carregar os pedidos" message="A consulta demorou demais para responder." onRetry={recargaLenta} />,
}
export const DadosDesatualizados: Story = {
  name: 'StaleDataAlert — dados desatualizados',
  render: () => <StaleDataAlert title="Não foi possível atualizar os pedidos" message="Sem conexão com o servidor." onRetry={recargaLenta} />,
}

/** Padrão das telas Pedidos, Central de Despacho e Entregas: aviso no topo quando há dados antigos, erro por seção quando não há. */
export const TelaOperacional: Story = {
  name: 'Tela operacional — erro por seção',
  render: () => (
    <div className="grid max-w-3xl gap-4">
      <StaleDataAlert title="Não foi possível atualizar a Central" message="Sem conexão com o servidor." onRetry={recargaLenta} />
      <Card title="Pedidos prontos"><SkeletonList rows={2} label="Carregando pedidos" /></Card>
      <Card title="Entregadores">
        <LoadError title="Não foi possível carregar os entregadores" message="A consulta demorou demais para responder." onRetry={recargaLenta} />
      </Card>
    </div>
  ),
}
