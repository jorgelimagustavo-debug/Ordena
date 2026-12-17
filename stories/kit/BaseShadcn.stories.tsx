import { useEffect, useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Link } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, Field, FieldControl, Input, Modal, Select, Textarea, useToast } from '@/components/ui'
import { cn } from '@/lib/utils'
import { sheetOrDialog } from '@/lib/motion'

/**
 * Camada 2: base shadcn/ui (src/components/ui/*). As telas continuam usando Button, Modal, Drawer e confirmAction
 * de src/components/ui.tsx; estas peças são a base deles e servem para compor componentes novos no mesmo padrão.
 * - `cn` (src/lib/utils.ts): clsx, sem tailwind-merge (mantém o visual e o bundle; ver DESIGN-SYSTEM.md).
 * - `buttonVariants` (cva) + `asChild` (Radix Slot): aparência de botão em links e outros elementos.
 * - `Dialog*` (Radix): foco preso, Esc só no topo, foco devolvido, fundo inerte para leitores de tela.
 * - `Field` (padrão FormControl): dica e erro fora do rótulo, ligados ao controle por aria-describedby; erro marca aria-invalid.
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

/** Lê o que o leitor de tela recebe de um campo: nome (rótulo), estado e descrição (dica ou erro). */
function Leitura({ alvo }: { alvo: string }) {
  const [texto, setTexto] = useState('')
  useEffect(() => {
    const ler = () => {
      const el = document.getElementById(alvo)
      if (!el) return
      const desc = (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).filter(Boolean).join(' ')
      const nome = el.closest('label')?.querySelector('span')?.textContent ?? ''
      setTexto(`${nome}${el.getAttribute('aria-invalid') === 'true' ? ', inválido' : ''}${desc ? `, ${desc}` : ''}`)
    }
    ler()
    const obs = new MutationObserver(ler)
    obs.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true })
    return () => obs.disconnect()
  }, [alvo])
  return <p className="text-xs text-stone-500" data-testid={`leitura-${alvo}`}>Leitor de tela: “{texto}”</p>
}

function Estados() {
  const foco = useRef<HTMLButtonElement>(null)
  useEffect(() => { foco.current?.focus() }, [])
  const [troco, setTroco] = useState('abc')
  const erro = troco && !/^\d+([,.]\d{1,2})?$/.test(troco) ? 'Informe só números, ex.: 100 ou 50,00.' : undefined
  return (
    <div className="grid max-w-3xl gap-6">
      <section aria-labelledby="est-botoes" className="space-y-3">
        <h3 id="est-botoes" className="text-sm font-semibold text-stone-700">Botões: foco, desativado e carregando</h3>
        <div className="flex flex-wrap items-center gap-3">
          <Button ref={foco}>Com foco (anel do DS)</Button>
          <Button variant="secondary">Secundário</Button>
          <Button disabled>Desativado</Button>
          <Button variant="secondary" disabled>Secundário desativado</Button>
          <Button variant="ghost" disabled>Discreto desativado</Button>
          <Button variant="danger" disabled>Excluir desativado</Button>
          <Button loading>Salvando</Button>
        </div>
      </section>
      <section aria-labelledby="est-campos" className="grid gap-4 sm:grid-cols-2">
        <h3 id="est-campos" className="text-sm font-semibold text-stone-700 sm:col-span-2">Campos: dica, erro e desativado (ligados por aria-describedby)</h3>
        <div className="space-y-1">
          <Field label="WhatsApp" hint="Com DDD, só números."><Input id="campo-dica" inputMode="tel" placeholder="(41) 99999-0000" /></Field>
          <Leitura alvo="campo-dica" />
        </div>
        <div className="space-y-1">
          <Field label="Troco para" hint="Deixe em branco se não precisar." error={erro}>
            <Input id="campo-erro" inputMode="decimal" value={troco} onChange={(e) => setTroco(e.target.value)} />
          </Field>
          <Leitura alvo="campo-erro" />
        </div>
        <Field label="Forma de pagamento (desativada)" hint="Definida pela loja."><Select disabled><option>Pix</option></Select></Field>
        <Field label="Observação (desativada)"><Textarea defaultValue="Campo somente leitura." disabled /></Field>
        <div className="space-y-1 sm:col-span-2">
          <Field label="Logo" hint="Quadrado, PNG ou JPG até 5 MB">
            <FieldControl><input id="campo-arquivo" type="file" aria-label="Enviar logo" accept="image/png,image/jpeg" className="text-sm" /></FieldControl>
          </Field>
          <p className="text-xs text-stone-500">Controle fora do kit (arquivo) recebe a mesma ligação pelo <code>FieldControl</code>.</p>
        </div>
      </section>
    </div>
  )
}

export const EstadosFocoDesativadoErro: Story = { name: 'Estados: foco, desativado e erro', render: () => <Estados /> }

function ModalComValidacao() {
  const [open, setOpen] = useState(false)
  const [nome, setNome] = useState('')
  const [erro, setErro] = useState<string>()
  const campo = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const salvar = () => {
    if (!nome.trim()) { setErro('Informe o nome da mesa.'); campo.current?.focus(); return }
    setOpen(false); toast(`Mesa "${nome.trim()}" salva (exemplo)`, 'ok'); setNome(''); setErro(undefined)
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>Nova mesa</Button>
      <Modal open={open} onClose={() => { setOpen(false); setErro(undefined) }} title="Nova mesa"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={salvar}>Salvar</Button></>}>
        <Field label="Nome da mesa" hint="Ex.: Mesa 4, Varanda 2" error={erro}>
          <Input id="modal-nome" ref={campo} value={nome} onChange={(e) => { setNome(e.target.value); setErro(undefined) }} />
        </Field>
        <Leitura alvo="modal-nome" />
      </Modal>
    </>
  )
}

export const ModalComErroDeCampo: Story = { name: 'Modal com erro de campo', render: () => <ModalComValidacao /> }
