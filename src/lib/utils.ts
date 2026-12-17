import { clsx, type ClassValue } from 'clsx'

/*
 * `cn`: junta classes condicionais (clsx), no formato do shadcn/ui. Aceita textos, listas e objetos
 * ({ 'bg-ink': ativo }); para textos, o resultado é o mesmo do `cn` anterior (filtra vazios e junta com espaço).
 *
 * De propósito SEM tailwind-merge: medido na Camada 2, ele custaria ~9 KB gzip no bundle principal da vitrine
 * e mudaria o visual atual. Ele remove classes que no Tailwind 4 continuam valendo (ex.: `leading-none` antes de
 * `text-lg`, que mexia na altura do logotipo) e troca qual classe vence em conflitos que hoje o CSS resolve.
 * Por isso, ao sobrepor o padrão de um componente, prefira uma variante (cva) a passar uma classe que concorre
 * com outra do mesmo grupo (ex.: `p-0` sobre `px-3.5`).
 */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}
