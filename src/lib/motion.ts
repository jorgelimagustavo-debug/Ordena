import type { Transition } from 'motion/react'

/*
 * Padrões de movimento do ORDENA (presets do Motion). Os valores são os mesmos tokens de src/index.css
 * (--ease-ordena, --duration-fast, --duration-base): curtos e suaves, nunca bloqueiam clique nem foco.
 *
 * Regras:
 * - Tudo roda dentro do <MotionProvider> (components/motion.tsx), com reducedMotion="user": quem pede
 *   movimento reduzido no sistema não vê deslocamento nem escala (só a troca de opacidade, instantânea o
 *   bastante para não atrasar nada).
 * - Diálogos, gavetas e menus animam só a ENTRADA. O fechamento continua imediato, então o foco volta
 *   na hora a quem abriu e nada fica por cima da tela capturando cliques.
 * - Saída animada (exit) só onde nada depende do elemento sumir na hora (ex.: cartões dentro de <Presence>).
 */

/** --ease-ordena: cubic-bezier(0.2, 0, 0, 1) */
export const EASE_ORDENA = [0.2, 0, 0, 1] as const
/** --duration-fast / --duration-base, em segundos. */
export const DURATION = { fast: 0.12, base: 0.2 } as const

export const transitions = {
  fast: { duration: DURATION.fast, ease: EASE_ORDENA },
  base: { duration: DURATION.base, ease: EASE_ORDENA },
} satisfies Record<string, Transition>

/** Fundo escurecido de modal e gaveta. */
export const fade = {
  initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: transitions.base,
} as const

/** Folha que sobe de baixo (modal e confirmação no celular). */
export const sheetUp = {
  initial: { y: 24, opacity: 0.6 }, animate: { y: 0, opacity: 1 }, exit: { y: 24, opacity: 0 }, transition: transitions.base,
} as const

/** Diálogo centralizado (modal e confirmação a partir de 640 px). */
export const dialogIn = {
  initial: { scale: 0.97, opacity: 0 }, animate: { scale: 1, opacity: 1 }, exit: { scale: 0.97, opacity: 0 }, transition: transitions.base,
} as const

/** Gaveta lateral que entra pela esquerda. */
export const drawerIn = {
  initial: { x: '-100%' }, animate: { x: 0 }, exit: { x: '-100%' }, transition: transitions.base,
} as const

/** Menus suspensos e popovers. */
export const pop = {
  initial: { y: -4, scale: 0.98, opacity: 0 }, animate: { y: 0, scale: 1, opacity: 1 }, exit: { y: -4, scale: 0.98, opacity: 0 }, transition: transitions.fast,
} as const

/** Cartões e itens de lista que aparecem (confirmações, resultados, avisos de página). */
export const rise = {
  initial: { y: 8, opacity: 0 }, animate: { y: 0, opacity: 1 }, exit: { y: -4, opacity: 0 }, transition: transitions.base,
} as const

/** Mesmo corte do Tailwind `sm` (40rem) usado pelos diálogos. */
export const WIDE_QUERY = '(min-width: 40rem)'

/** Folha no celular, diálogo no computador — decidido na abertura. */
export function sheetOrDialog() {
  const wide = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches
  return wide ? dialogIn : sheetUp
}

/** Escalonamento curto para listas (no máximo 6 itens animados em sequência; o resto entra junto). */
export function stagger(index: number) {
  return { ...rise, transition: { ...transitions.base, delay: Math.min(index, 6) * 0.03 } }
}
