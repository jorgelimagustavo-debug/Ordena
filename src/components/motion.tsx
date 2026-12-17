import type { ReactNode } from 'react'
import { AnimatePresence, LazyMotion, MotionConfig, m } from 'motion/react'
import { rise, transitions } from '@/lib/motion'

/*
 * Peças de movimento do ORDENA. Use sempre `m.*` (e não `motion.*`): o LazyMotion carrega só o pacote
 * de animações de DOM, o que mantém o bundle da vitrine leve. Presets em src/lib/motion.ts.
 */

// Os recursos de animação (~28 KB gzip) ficam num pedaço separado do bundle, pedido assim que o app monta,
// em paralelo com a primeira tela. Assim a vitrine não carrega animação antes do que importa.
const loadFeatures = () => import('@/lib/motion-features').then((r) => r.default)

/**
 * Montado uma vez na raiz do app (e no Storybook). reducedMotion="user" segue a preferência do sistema;
 * `strict` faz o build falhar cedo se alguém usar `motion.*` (que carregaria o pacote inteiro).
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user" transition={transitions.base}>{children}</MotionConfig>
    </LazyMotion>
  )
}

/** Bloco que aparece subindo de leve (confirmações, resultados). Não muda layout nem foco. */
export function Reveal({ children, className, as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'li' }) {
  const C = m[as]
  return <C className={className} {...rise}>{children}</C>
}

/** Entrada e saída animadas para itens que aparecem e somem (cada filho precisa de `key`). */
export function Presence({ children, initial = false }: { children: ReactNode; initial?: boolean }) {
  return <AnimatePresence initial={initial}>{children}</AnimatePresence>
}

export { m }
