import { useRef } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button, Card, useToast } from '@/components/ui'
import { notify, NotifyCard } from '@/lib/notify'

/**
 * Ponto único de notificações (Sonner), em src/lib/notify.tsx.
 *
 * - A área de avisos (`<Notifications />`) é montada uma vez só, pelo ToastProvider da raiz do app.
 * - Telas novas: `notify.success / error / warning / info / copy`. Telas antigas: `useToast()` →
 *   `toast(texto, tom)`, que chama o mesmo módulo (mesma aparência, mesmos tempos).
 * - Sucesso e informação somem em 3,5 s; erro, atenção e avisos com ação ficam 7 s. Passar o mouse pausa;
 *   no celular, arrastar para o lado fecha. Erro é anunciado na hora pelo leitor de tela (role=alert).
 */
const meta = { title: 'Kit de UI/Notificações (Sonner)', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Painel() {
  const toast = useToast()
  const n = useRef(0)
  return (
    <div className="grid max-w-3xl gap-4">
      <Card title="Tons">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => notify.success('Pedido #128 aceito')}>Sucesso</Button>
          <Button variant="danger" onClick={() => notify.error('Não foi possível salvar o produto', { description: 'Verifique a conexão e tente de novo. Nada foi alterado.' })}>Erro</Button>
          <Button variant="secondary" onClick={() => notify.warning('Estoque baixo em 2 itens')}>Atenção</Button>
          <Button variant="ghost" onClick={() => notify.info('Novo pedido recebido', { description: 'Mesa 4 · 2 itens' })}>Informação</Button>
        </div>
      </Card>
      <Card title="Ações">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => notify.success('Produto ocultado do cardápio', { action: { label: 'Desfazer', onClick: () => notify.info('Produto visível de novo') } })}>Com "Desfazer"</Button>
          <Button variant="secondary" onClick={() => notify.copy('https://ordenaapp.com.br/pizzaria-exemplo', { success: 'Link copiado' })}>Copiar link da loja</Button>
          <Button variant="secondary" onClick={() => {
            notify.info('Salvando cardápio…', { id: 'salvar', duration: 60_000 })
            setTimeout(() => notify.success('Cardápio salvo', { id: 'salvar' }), 1200)
          }}>Mesmo aviso atualizado (id)</Button>
        </div>
        <p className="mt-2 text-xs text-stone-500">"Copiar link" usa a área de transferência do navegador; se ele recusar (ex.: iframe sem permissão), aparece o aviso de erro com a orientação.</p>
      </Card>
      <Card title="Fila e compatibilidade">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => { for (let i = 0; i < 6; i++) setTimeout(() => notify.success(`Pedido #${130 + (n.current++)} aceito`), i * 150) }}>6 avisos seguidos (mostra 4)</Button>
          <Button variant="secondary" onClick={() => toast('Aviso pela API antiga: toast(texto)')}>useToast() antigo</Button>
          <Button variant="ghost" onClick={() => notify.dismiss()}>Fechar todos</Button>
        </div>
      </Card>
    </div>
  )
}
export const Demonstracao: Story = { name: 'Demonstração (clique nos botões)', render: () => <Painel /> }

/** Os cartões parados, para conferir cor, contraste e o botão "Fechar aviso" nos 4 tons. */
export const Cartoes: Story = {
  name: 'Cartões (referência visual)',
  render: () => (
    <div className="grid max-w-md gap-2">
      <NotifyCard tone="ok" message="Pedido #128 aceito" onClose={() => {}} />
      <NotifyCard tone="info" message="Novo pedido recebido" description="Mesa 4 · 2 itens" onClose={() => {}} />
      <NotifyCard tone="warning" message="Estoque baixo em 2 itens" action={{ label: 'Ver estoque', onClick: () => {} }} onClose={() => {}} />
      <NotifyCard tone="error" message="Não foi possível salvar o produto" description="Verifique a conexão e tente de novo. Nada foi alterado." onClose={() => {}} />
      <NotifyCard tone="ok" message="Produto ocultado do cardápio" action={{ label: 'Desfazer', onClick: () => {} }} onClose={() => {}} />
    </div>
  ),
}
