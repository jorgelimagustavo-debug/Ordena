import { createContext, useContext, useId, type ComponentProps, type ReactNode } from 'react'
import { Slot } from '@radix-ui/react-slot'

/*
 * Campo de formulário no padrão do FormControl do shadcn/ui (só o Slot do Radix, já usado pelo Button):
 * o rótulo continua envolvendo o controle (clicar no texto foca o campo), e a dica e o erro
 * ficam fora do <label> com id próprio. Input, Textarea e Select dentro do Field recebem
 * aria-describedby (erro ou dica) e aria-invalid quando há erro — o leitor de tela anuncia
 * "WhatsApp, inválido, Informe um WhatsApp com DDD" em vez de juntar tudo no nome do campo.
 */
interface FieldState { describedBy?: string; invalid: boolean }
const FieldContext = createContext<FieldState | null>(null)

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  const id = useId()
  const hintId = `${id}-dica`
  const errorId = `${id}-erro`
  const state: FieldState = { describedBy: error ? errorId : hint ? hintId : undefined, invalid: !!error }
  return (
    <div className="block space-y-1">
      <label className="block space-y-1">
        <span className="text-sm font-medium text-stone-700">{label}</span>
        <FieldContext.Provider value={state}>{children}</FieldContext.Provider>
      </label>
      {hint && !error && <span id={hintId} className="block text-xs text-stone-500">{hint}</span>}
      {error && <span id={errorId} className="block text-xs text-danger-700">{error}</span>}
    </div>
  )
}

type AriaProps = { 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling' }

/** Soma a ligação do Field às props do controle; o que a tela passar explicitamente vale mais. */
export function useFieldControl<P extends AriaProps>(props: P): P {
  const field = useContext(FieldContext)
  if (!field) return props
  return {
    ...props,
    'aria-describedby': mergeIds(props['aria-describedby'], field.describedBy),
    'aria-invalid': props['aria-invalid'] ?? (field.invalid || undefined),
  }
}

export function mergeIds(...ids: (string | undefined)[]): string | undefined {
  const out = [...new Set(ids.flatMap((v) => v?.split(/\s+/) ?? []).filter(Boolean))]
  return out.length ? out.join(' ') : undefined
}

/** Para um controle que não é Input/Textarea/Select (ex.: <input type="file">): repassa a ligação ao filho, como o FormControl do shadcn. */
export function FieldControl(props: ComponentProps<typeof Slot>) {
  return <Slot {...useFieldControl(props)} />
}
