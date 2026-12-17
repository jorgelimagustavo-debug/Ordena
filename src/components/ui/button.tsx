import type { ComponentProps } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Botão base no padrão shadcn/ui (cva + Slot), com as variantes e medidas do ORDENA Design System.
 * As classes são as mesmas do botão anterior (src/components/ui.tsx): adotar não muda a aparência.
 * Em tela de toque (pointer: coarse) todo botão tem ao menos 44 px de altura (WCAG 2.5.5 / Apple HIG).
 */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-control px-3.5 py-2 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed pointer-coarse:min-h-11',
  {
    variants: {
      variant: {
        primary: 'bg-ink text-white hover:bg-stone-800 disabled:bg-stone-400',
        secondary: 'bg-white text-stone-800 border border-stone-300 hover:bg-stone-100 disabled:text-stone-400',
        ghost: 'text-stone-700 hover:bg-stone-100 disabled:text-stone-400',
        danger: 'bg-danger-600 text-white hover:bg-danger-700 disabled:bg-danger-300',
      },
    },
    defaultVariants: { variant: 'primary' },
  },
)

export type Variant = NonNullable<VariantProps<typeof buttonVariants>['variant']>

export function buttonClass(variant: Variant = 'primary', className?: string) {
  return cn(buttonVariants({ variant }), className)
}

export type ButtonProps = ComponentProps<'button'> & {
  variant?: Variant
  /** Mostra o carregando e bloqueia novos cliques (aria-busy). */
  loading?: boolean
  /** Aplica a aparência de botão ao filho único (ex.: um <Link>), sem envolvê-lo num <button>. */
  asChild?: boolean
}

export function Button({ variant = 'primary', loading, asChild, className, children, disabled, ...rest }: ButtonProps) {
  if (asChild) return <Slot {...rest} className={buttonClass(variant, className)}>{children}</Slot>
  return (
    <button {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, className)}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}
