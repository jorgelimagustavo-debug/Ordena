// Sem dependências de propósito: o diálogo (pedaço `dialogs`) usa isto sem puxar o dnd kit.
export const DRAG_ROLE = 'item arrastável'

/** Verdadeiro quando o foco está numa alça no meio de um arraste por teclado (o Esc é do arraste, não do diálogo). */
export function isDragHandleActive(el: Element | null): boolean {
  return !!el && el.getAttribute('aria-roledescription') === DRAG_ROLE && el.getAttribute('aria-pressed') === 'true'
}
