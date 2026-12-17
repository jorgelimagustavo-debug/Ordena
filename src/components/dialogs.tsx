import { useRef, type ReactNode } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { drawerIn, sheetOrDialog } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'

/*
 * Aparência dos diálogos do ORDENA sobre a base shadcn/ui (src/components/ui/dialog.tsx, Radix).
 * Este módulo é um pedaço separado do bundle: as telas usam Modal, Drawer e confirmAction de
 * src/components/ui.tsx, que o carregam sob demanda (e de antemão, quando o navegador fica ocioso).
 * Assim o Radix (~15 KB gzip) não pesa no primeiro carregamento da vitrine no celular.
 * Cada vista só é montada enquanto o diálogo está aberto; fechar = desmontar (foco volta a quem abriu).
 */

const keepOpen = (onClose: () => void) => (o: boolean) => { if (!o) onClose() }

export interface ModalViewProps { onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }

export function ModalView({ onClose, title, children, footer, wide }: ModalViewProps) {
  return (
    <Dialog open onOpenChange={keepOpen(onClose)}>
      <DialogPortal>
        <DialogOverlay className="z-50 flex items-end justify-center sm:items-center sm:p-4">
          <DialogContent motion={sheetOrDialog()} aria-describedby={undefined}
            className={cn('max-h-[92vh] w-full overflow-y-auto rounded-t-sheet bg-white shadow-e3 sm:rounded-sheet', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
            <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-stone-100 bg-white py-2 pl-5 pr-3">
              <DialogTitle className="font-semibold">{title}</DialogTitle>
              <button type="button" onClick={onClose} aria-label="Fechar" className="grid size-10 shrink-0 place-items-center rounded-control text-stone-600 hover:bg-stone-100 hover:text-ink"><X className="size-5" aria-hidden /></button>
            </header>
            <div className="space-y-4 p-5">{children}</div>
            {footer && <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-stone-100 bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
          </DialogContent>
        </DialogOverlay>
      </DialogPortal>
    </Dialog>
  )
}

export interface DrawerViewProps { onClose: () => void; title: string; children: ReactNode; closeLabel: string; className?: string }

export function DrawerView({ onClose, title, children, closeLabel, className }: DrawerViewProps) {
  return (
    <Dialog open onOpenChange={keepOpen(onClose)}>
      <DialogPortal>
        <DialogOverlay className="z-50">
          <DialogContent motion={drawerIn} aria-describedby={undefined}
            className={cn('relative flex h-full w-[min(20rem,86vw)] flex-col shadow-e3', className ?? 'bg-white')}>
            {/* a gaveta não mostra título; o nome acessível vem daqui */}
            <DialogTitle className="sr-only">{title}</DialogTitle>
            <button type="button" onClick={onClose} aria-label={closeLabel}
              className="absolute right-2 top-[max(0.5rem,env(safe-area-inset-top))] z-10 grid size-11 place-items-center rounded-control text-current opacity-70 hover:bg-black/5 hover:opacity-100">
              <X className="size-5" aria-hidden /></button>
            {children}
          </DialogContent>
        </DialogOverlay>
      </DialogPortal>
    </Dialog>
  )
}

export interface ConfirmViewProps {
  message: ReactNode
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
  onFinish: (ok: boolean) => void
}

/** Confirmação (role="alertdialog"). 'danger' pinta o botão de vermelho e põe o foco inicial em "Cancelar". */
export function ConfirmView({ message, title, confirmLabel, cancelLabel, tone, onFinish }: ConfirmViewProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const okRef = useRef<HTMLButtonElement>(null)
  const danger = tone === 'danger'
  return (
    <Dialog open onOpenChange={keepOpen(() => onFinish(false))}>
      <DialogPortal>
        <DialogOverlay className="z-[70] flex items-end justify-center sm:items-center sm:p-4">
          <DialogContent motion={sheetOrDialog()} role="alertdialog" initialFocus={danger ? cancelRef : okRef}
            className="w-full rounded-t-sheet bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-e3 sm:max-w-md sm:rounded-sheet">
            <div className="flex gap-3">
              {danger && <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-danger-50 text-danger-600"><AlertTriangle className="size-5" /></span>}
              <div className="min-w-0">
                <DialogTitle className="text-h2 font-semibold text-ink">{title ?? 'Confirmar ação'}</DialogTitle>
                <DialogDescription asChild><div className="mt-1 whitespace-pre-line text-sm text-stone-600">{message}</div></DialogDescription>
              </div>
            </div>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button ref={cancelRef} variant="secondary" className="py-2.5 sm:py-2" onClick={() => onFinish(false)}>{cancelLabel ?? 'Cancelar'}</Button>
              <Button ref={okRef} variant={danger ? 'danger' : 'primary'} className="py-2.5 sm:py-2" onClick={() => onFinish(true)}>{confirmLabel ?? 'Confirmar'}</Button>
            </div>
          </DialogContent>
        </DialogOverlay>
      </DialogPortal>
    </Dialog>
  )
}
