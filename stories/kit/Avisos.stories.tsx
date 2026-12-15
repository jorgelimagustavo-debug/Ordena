import type { Meta, StoryObj } from '@storybook/react-vite'
import { Alert, Button, useToast } from '@/components/ui'

/** Avisos e notificações: Alert (na tela) e toast (notificação temporária, via useToast). */
const meta = { title: 'Kit de UI/Avisos e notificações', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Alertas: Story = {
  name: 'Alert',
  render: () => (
    <div className="grid max-w-xl gap-3">
      <Alert tone="success" title="Cardápio publicado">Os clientes já veem as alterações.</Alert>
      <Alert tone="warning" title="Impressora desconectada">Os pedidos continuam chegando na tela.</Alert>
      <Alert tone="danger" title="Falha ao salvar" action={<Button variant="secondary">Tentar de novo</Button>}>Verifique a conexão.</Alert>
      <Alert tone="info" onClose={() => {}}>Aviso informativo que pode ser fechado.</Alert>
    </div>
  ),
}

function ToastDemo() {
  const toast = useToast()
  return (
    <div className="flex flex-wrap gap-3">
      <Button onClick={() => toast('Pedido atualizado')}>Sucesso</Button>
      <Button variant="secondary" onClick={() => toast('Não foi possível salvar', 'error')}>Erro</Button>
      <Button variant="secondary" onClick={() => toast('Estoque baixo em 2 itens', 'warning')}>Atenção</Button>
      <Button variant="ghost" onClick={() => toast('Novo pedido recebido', 'info')}>Informação</Button>
    </div>
  )
}
/** Notificações temporárias. O ToastProvider já envolve todas as histórias (como no app). */
export const Notificacoes: Story = { name: 'Toast (useToast)', render: () => <ToastDemo /> }
