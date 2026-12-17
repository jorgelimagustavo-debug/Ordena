import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Link } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, Field, Input, Modal, useToast } from '@/components/ui'
import { cn } from '@/lib/utils'
import { sheetOrDialog } from '@/lib/motion'

/**
 * Camada 2: base shadcn/ui (src/components/ui/*). As telas continuam usando Button, Modal, Drawer e confirmAction
 * de src/components/ui.tsx; estas peças são a base deles e servem para compor componentes novos no mesmo padrão.
 * - `cn` (src/lib/utils.ts): clsx, sem tailwind-merge (mantém o visual e o bundle; ver DESIGN-SYSTEM.md).
 * - `buttonVariants` (cva) + `asChild` (Radix Slot): aparência de botão em links e outros elementos.
 * - `Dialog*` (Radix): foco preso, Esc só no topo, foco devolvido, fundo inerte para leitores de tela.
 */
const meta = { title: 'Kit de UI/Base shadcn', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const BotaoComoLink: Story = {
  name: 'Botão como link (asChild)',
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button asChild><Link to="/app/exemplo/pedidos">Ver pedidos<ArrowRight className="size-4" aria-hidden /></Link></Button>
      <Button asChild variant="secondary"><a href="#ajuda">Central de ajuda</a></Button>
      <span className={cn(buttonVariants({ variant: 'ghost' }), 'cursor-default')}>buttonVariants em outro elemento</span>
    </div>
  ),
}

function DialogBase() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Abrir diálogo composto</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPortal>
          <DialogOverlay className="z-50 flex items-end justify-center sm:items-center sm:p-4">
            <DialogContent motion={sheetOrDialog()} className="w-full rounded-t-sheet bg-white p-5 shadow-e3 sm:max-w-md sm:rounded-sheet">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <DialogTitle className="text-h2 font-semibold text-ink">Diálogo composto</DialogTitle>
                  <DialogDescription className="mt-1 text-sm text-muted">Montado direto com as peças da base, com a mesma aparência do Modal.</DialogDescription>
                </div>
                <DialogClose asChild>
                  <button type="button" aria-label="Fechar" className="grid size-10 shrink-0 place-items-center rounded-control text-stone-600 hover:bg-stone-100 hover:text-ink"><X className="size-5" aria-hidden /></button>
                </DialogClose>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <DialogClose asChild><Button variant="secondary">Cancelar</Button></DialogClose>
                <Button onClick={() => setOpen(false)}>Concluir</Button>
              </div>
            </DialogContent>
          </DialogOverlay>
        </DialogPortal>
      </Dialog>
    </>
  )
}
export const DialogoComposto: Story = { name: 'Diálogo composto (Dialog*)', render: () => <DialogBase /> }

function Empilhado() {
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState('—')
  const toast = useToast()
  return (
    <div className="space-y-2">
      <Button onClick={() => setOpen(true)}>Abrir modal</Button>
      <p className="text-sm text-muted">Resposta da confirmação: <span data-testid="resposta">{answer}</span></p>
      <Modal open={open} onClose={() => setOpen(false)} title="Modal com aviso e confirmação">
        <p className="text-sm text-muted">O aviso continua clicável sem fechar o modal; a confirmação abre por cima e Esc fecha só ela.</p>
        <Field label="Observação"><Input placeholder="Digite à vontade: o foco não sai do campo" /></Field>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => toast('Aviso de exemplo sobre o modal', 'info')}>Mostrar aviso</Button>
          <Button variant="secondary" onClick={async () => setAnswer((await confirmAction({ title: 'Confirmar por cima?', message: 'Nada é salvo.' })) ? 'confirmado' : 'cancelado')}>Confirmação por cima</Button>
        </div>
      </Modal>
    </div>
  )
}
export const ModalComAvisoEConfirmacao: Story = { name: 'Modal com aviso e confirmação', render: () => <Empilhado /> }
