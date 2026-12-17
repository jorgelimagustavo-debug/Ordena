import { useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { m, type HTMLMotionProps } from 'motion/react'
import { fade } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { isDragHandleActive } from '@/components/ui/drag-role'

/*
 * Diálogo base no padrão shadcn/ui, sobre o Radix Dialog: foco preso, Esc só na camada do topo,
 * foco devolvido a quem abriu, rolagem do fundo travada e o resto da página fora do alcance de
 * leitores de tela e do Tab enquanto o diálogo está aberto (o Radix poupa regiões aria-live,
 * então os avisos do Sonner continuam sendo anunciados).
 * A entrada continua com os presets do Motion (src/lib/motion.ts), que respeitam "reduzir movimento".
 * As telas usam Modal, Drawer e confirmAction (src/components/ui.tsx); estas peças são a base deles.
 */
export const Dialog = DialogPrimitive.Root
export const DialogPortal = DialogPrimitive.Portal
export const DialogTitle = DialogPrimitive.Title
export const DialogDescription = DialogPrimitive.Description
export const DialogClose = DialogPrimitive.Close

/** Um aviso (Sonner) fica fora do diálogo, mas tocar nele (ou em "Fechar aviso") não pode fechar o diálogo. */
export function isToastTarget(target: EventTarget | null) {
  return typeof Element !== 'undefined' && target instanceof Element && !!target.closest('[data-sonner-toaster]')
}

/** Fundo escurecido. Envolve o conteúdo (rolagem dentro do fundo, como na documentação do Radix). */
export function DialogOverlay({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <DialogPrimitive.Overlay asChild>
      <m.div {...fade} className={cn('fixed inset-0 bg-black/40', className)}>{children}</m.div>
    </DialogPrimitive.Overlay>
  )
}

type ContentProps = Omit<ComponentProps<typeof DialogPrimitive.Content>, 'asChild' | 'onOpenAutoFocus' | 'onCloseAutoFocus'> & {
  /** Preset de entrada do Motion (sheetOrDialog(), drawerIn…). */
  motion?: Pick<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'transition'>
  /** Quem recebe o foco ao abrir. Padrão: o próprio diálogo (o leitor de tela anuncia o título; Tab vai ao 1º controle). */
  initialFocus?: RefObject<HTMLElement | null>
}

export function DialogContent({ motion, initialFocus, className, children, onPointerDownOutside, onInteractOutside, onEscapeKeyDown, ...rest }: ContentProps) {
  const ref = useRef<HTMLDivElement>(null)
  // Quem abriu o diálogo, lido já na 1ª renderização. O Radix devolve o foco ao <Dialog.Trigger>, que não
  // usamos (os diálogos abrem por estado), e, sem ele, ao que estava focado quando o foco foi preso. Só que
  // nesse momento o fundo já ficou `inert` e o botão de origem perdeu o foco (ficaria no <body>).
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement))
  return (
    <DialogPrimitive.Content
      asChild
      {...rest}
      // Ao fechar, o foco volta a quem abriu, se ainda existir e se o foco não estiver em outro diálogo aberto.
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        const now = document.activeElement
        if (now && now !== document.body && now.closest('[role="dialog"], [role="alertdialog"]')) return
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      }}
      // Foco inicial só ao abrir e só se nada dentro já estiver focado (ex.: campo com autoFocus):
      // nunca rouba o foco de um campo em edição (no celular isso fecharia o teclado).
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        const el = ref.current
        if (el && !el.contains(document.activeElement)) (initialFocus?.current ?? el).focus({ preventScroll: true })
      }}
      // Camada 3: durante um arraste por teclado (lista com dnd kit dentro do diálogo), o Esc cancela o arraste e não fecha o diálogo.
      onEscapeKeyDown={(e) => { if (isDragHandleActive(document.activeElement)) e.preventDefault(); onEscapeKeyDown?.(e) }}
      onPointerDownOutside={(e) => { if (isToastTarget(e.target)) e.preventDefault(); onPointerDownOutside?.(e) }}
      onInteractOutside={(e) => { if (isToastTarget(e.target)) e.preventDefault(); onInteractOutside?.(e) }}
    >
      <m.div {...motion} ref={ref} className={cn('outline-none', className)}>{children}</m.div>
    </DialogPrimitive.Content>
  )
}
