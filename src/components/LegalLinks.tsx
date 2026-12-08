// Links para a Política de Privacidade e os Termos de Uso (componente leve, fora do chunk das páginas legais).
export const SUPPORT_EMAIL = 'suporte@ordenaapp.com.br'

/** Links para os documentos legais, usados nos rodapés do site, da vitrine e do acompanhamento de pedido. */
export function LegalLinks({ className = '', newTab = false }: { className?: string; newTab?: boolean }) {
  const extra = newTab ? { target: '_blank', rel: 'noopener' } : {}
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500 ${className}`}>
      <a href="/privacidade" {...extra} className="underline-offset-2 hover:text-stone-800 hover:underline">Política de Privacidade</a>
      <a href="/termos" {...extra} className="underline-offset-2 hover:text-stone-800 hover:underline">Termos de Uso</a>
    </span>
  )
}
