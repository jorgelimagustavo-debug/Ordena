import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button, confirmAction, Drawer, Field, Input, Modal, useToast } from '@/components/ui'

/** Diálogos: Modal, Drawer e confirmAction. Todos prendem o foco, fecham com Esc e devolvem o foco ao botão de origem. */
const meta = { title: 'Kit de UI/Diálogos', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function ModalDemo({ wide, inicial = false }: { wide?: boolean; inicial?: boolean }) {
  const [open, setOpen] = useState(inicial)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Abrir modal</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Editar produto" wide={wide}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={() => setOpen(false)}>Salvar</Button></>}>
        <Field label="Nome"><Input defaultValue="Produto de exemplo" /></Field>
      </Modal>
    </>
  )
}
export const ModalPadrao: Story = { name: 'Modal', render: () => <ModalDemo inicial /> }
export const ModalLargo: Story = { name: 'Modal largo', render: () => <ModalDemo wide /> }

function DrawerDemo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Abrir gaveta</Button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Detalhes do pedido #101">
        <p className="text-sm text-stone-600">Conteúdo de exemplo da gaveta lateral.</p>
      </Drawer>
    </>
  )
}
export const Gaveta: Story = { name: 'Drawer', render: () => <DrawerDemo /> }

function ConfirmDemo() {
  const toast = useToast()
  return (
    <div className="flex flex-wrap gap-3">
      <Button variant="secondary" onClick={async () => toast((await confirmAction('Marcar o pedido #101 como pronto?')) ? 'Confirmado' : 'Cancelado', 'info')}>
        Confirmação simples
      </Button>
      <Button variant="danger" onClick={async () => {
        const ok = await confirmAction({ title: 'Excluir produto?', message: 'O produto de exemplo sai do cardápio.', confirmLabel: 'Excluir', tone: 'danger' })
        toast(ok ? 'Excluído (exemplo, nada foi gravado)' : 'Cancelado', ok ? 'ok' : 'info')
      }}>Confirmação destrutiva</Button>
    </div>
  )
}
/** confirmAction substitui o window.confirm: devolve uma Promise<boolean>. O host fica no ToastProvider. */
export const Confirmacao: Story = { name: 'confirmAction', render: () => <ConfirmDemo /> }
