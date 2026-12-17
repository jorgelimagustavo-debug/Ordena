import type { CSSProperties, ReactNode } from 'react'
import { Toaster, toast as sonner } from 'sonner'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { copyText } from '@/lib/clipboard'
import { trackEvent, type CopyKind } from '@/lib/analytics'

/*
 * Ponto único de notificações do ORDENA, sobre o Sonner.
 *
 * - `<Notifications />` é montado uma vez só (dentro do ToastProvider de components/ui.tsx).
 * - Telas novas usam `notify.success/error/warning/info/copy`; as antigas continuam com
 *   `useToast()` → `toast(texto, tom)`, que agora chama este mesmo módulo.
 * - O cartão é desenhado aqui com os tokens do Design System (o Sonner cuida da fila, do tempo,
 *   da pausa ao passar o mouse, do arrastar para fechar e da animação).
 */

export type NotifyTone = 'ok' | 'error' | 'warning' | 'info'

export interface NotifyAction { label: string; onClick: () => void }
export interface NotifyOptions {
  /** Linha de detalhe embaixo do texto principal. */
  description?: ReactNode
  /** Botão de ação no próprio aviso (ex.: "Desfazer", "Abrir"). Fecha o aviso ao clicar. */
  action?: NotifyAction
  /** Tempo na tela em ms. Padrão: 3,5 s (sucesso/info) e 7 s (erro/atenção ou com ação). */
  duration?: number
  /** Repetir o mesmo id substitui o aviso em vez de empilhar outro. */
  id?: string | number
}

/** Mesmos tempos do aviso anterior: erro e atenção ficam mais tempo para dar tempo de ler. */
export function notifyDuration(tone: NotifyTone, opts?: NotifyOptions): number {
  if (opts?.duration) return opts.duration
  return tone === 'error' || tone === 'warning' || opts?.action ? 7000 : 3500
}

const toneStyle: Record<NotifyTone, { box: string; icon: ReactNode; close: string; action: string }> = {
  ok: {
    box: 'bg-ink text-white',
    icon: <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-400" aria-hidden />,
    close: 'hover:bg-white/10', action: 'bg-white/15 text-white hover:bg-white/25',
  },
  error: {
    box: 'bg-danger-700 text-white',
    icon: <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />,
    close: 'hover:bg-white/10', action: 'bg-white/15 text-white hover:bg-white/25',
  },
  warning: {
    box: 'bg-warning-100 text-warning-950 ring-1 ring-warning-300',
    icon: <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-700" aria-hidden />,
    close: 'hover:bg-black/5', action: 'bg-warning-950 text-white hover:bg-warning-900',
  },
  info: {
    box: 'bg-ink text-white',
    icon: <Info className="mt-0.5 size-4 shrink-0 text-info-300" aria-hidden />,
    close: 'hover:bg-white/10', action: 'bg-white/15 text-white hover:bg-white/25',
  },
}

/** O cartão do aviso. Exportado para o Storybook e para os testes visuais. */
export function NotifyCard({ tone, message, description, action, onClose }:
  { tone: NotifyTone; message: ReactNode; description?: ReactNode; action?: NotifyAction; onClose: () => void }) {
  const s = toneStyle[tone]
  return (
    // Erro também é anunciado na hora (role=alert), como antes; os demais seguem a região "polite" do Sonner.
    <div role={tone === 'error' ? 'alert' : undefined} data-tone={tone}
      className={`pointer-events-auto mx-auto flex w-fit max-w-full items-start gap-2 rounded-card py-2.5 pl-4 pr-1.5 text-sm font-medium shadow-e2 ${s.box}`}>
      {s.icon}
      <div className="min-w-0 flex-1 py-px">
        <p>{message}</p>
        {description && <p className="mt-0.5 text-xs font-normal opacity-85">{description}</p>}
      </div>
      {action && (
        <button type="button" onClick={() => { action.onClick(); onClose() }}
          className={`-my-0.5 shrink-0 rounded-control px-2.5 py-1 text-xs font-semibold pointer-coarse:min-h-11 ${s.action}`}>
          {action.label}
        </button>
      )}
      <button type="button" onClick={onClose} aria-label="Fechar aviso"
        className={`-my-1 grid size-7 shrink-0 place-items-center rounded-control opacity-70 hover:opacity-100 pointer-coarse:-my-2.5 pointer-coarse:size-11 ${s.close}`}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  )
}

/**
 * O Sonner pausa o tempo enquanto o ponteiro está sobre os avisos. No celular um toque deixa o "hover"
 * parado ali, e o aviso ficaria cobrindo a tela até tocar em outro lugar. Por isso todo aviso tem um
 * tempo máximo: a pausa vale, mas ele sai no máximo HOVER_GRACE_MS depois do tempo normal.
 */
export const HOVER_GRACE_MS = 5000
const hardStops = new Map<string | number, ReturnType<typeof setTimeout>>()

function show(tone: NotifyTone, message: ReactNode, opts?: NotifyOptions) {
  const duration = notifyDuration(tone, opts)
  const id = sonner.custom((tid) => (
    <NotifyCard tone={tone} message={message} description={opts?.description} action={opts?.action} onClose={() => sonner.dismiss(tid)} />
  ), { id: opts?.id, duration })
  // mesmo id = aviso atualizado: o prazo antigo não pode derrubar o novo
  clearTimeout(hardStops.get(id))
  hardStops.set(id, setTimeout(() => { hardStops.delete(id); sonner.dismiss(id) }, duration + HOVER_GRACE_MS))
  return id
}

export interface CopyOptions {
  /** Aviso de sucesso. Padrão: "Copiado". */
  success?: string
  /** Aviso se o navegador recusar. Padrão: pede para copiar manualmente. */
  failure?: string
  /** O que foi copiado, para a análise de uso (nunca o texto em si). */
  kind?: CopyKind
}

/**
 * Notificações do ORDENA. Chamável como a API antiga (`notify(texto, 'error')`) ou pelos atalhos.
 * Retorna o id do aviso (para `notify.dismiss(id)`).
 */
export const notify = Object.assign(
  (message: ReactNode, tone: NotifyTone = 'ok', opts?: NotifyOptions) => show(tone, message, opts),
  {
    success: (message: ReactNode, opts?: NotifyOptions) => show('ok', message, opts),
    error: (message: ReactNode, opts?: NotifyOptions) => show('error', message, opts),
    warning: (message: ReactNode, opts?: NotifyOptions) => show('warning', message, opts),
    info: (message: ReactNode, opts?: NotifyOptions) => show('info', message, opts),
    dismiss: (id?: string | number) => { sonner.dismiss(id) },
    /** Copia o texto e avisa o resultado. Retorna true se copiou. */
    copy: async (text: string, o?: CopyOptions): Promise<boolean> => {
      const ok = await copyText(text)
      if (o?.kind) trackEvent('content_copied', { kind: o.kind, ok })
      if (ok) show('ok', o?.success ?? 'Copiado')
      else show('error', o?.failure ?? 'Não foi possível copiar. Selecione o texto e copie manualmente.')
      return ok
    },
  },
)

// O Sonner usa a largura em --width (no celular, a largura toda com margem). O cartão ocupa só o
// tamanho do texto, centralizado; a faixa em volta não pega clique (ver [data-sonner-toast] em index.css).
const toasterStyle = { '--width': 'min(28rem, calc(100vw - 2rem))' } as CSSProperties

/**
 * A área de avisos. No topo e ao centro: as barras fixas de ação (seleção em massa, revisão de
 * importação) ficam embaixo e não escondem o aviso. Montar uma vez só.
 */
export function Notifications() {
  return (
    <Toaster position="top-center" expand visibleToasts={4} gap={8} containerAriaLabel="Notificações"
      offset={{ top: 'max(0.75rem, env(safe-area-inset-top))' }} mobileOffset={{ top: 'max(0.75rem, env(safe-area-inset-top))', left: '1rem', right: '1rem' }}
      style={toasterStyle} />
  )
}
