// Molduras dos 3 ambientes visuais do ORDENA®, feitas com as peças reais (sem redesenho):
//  • claro   — painel do estabelecimento e telas públicas: fundo "paper";
//  • escuro  — ambiente MASTER: PanelShell real com tone="dark" (o conteúdo continua sobre "paper", como no app);
//  • noturno — home pública e descoberta de lojas: fundo night-950 e texto night-text (tokens night-*).
import type { ReactNode } from 'react'
import { Building2, FlaskConical, Gauge, Layers, LogOut, ScrollText, Settings, Store } from 'lucide-react'
import { PanelShell } from '@/components/PanelShell'
import { Logo, LogoMark } from '@/components/Logo'

export type Theme = 'claro' | 'escuro' | 'noturno'

// mesmos itens do MasterShell (src/pages/master/MasterShell.tsx), só para a moldura
const MASTER_ITEMS = [
  { to: '/master', label: 'Indicadores', icon: Gauge, end: true },
  { to: '/master/estabelecimentos', label: 'Estabelecimentos', icon: Building2 },
  { to: '/master/planos', label: 'Planos e recursos', icon: Layers },
  { to: '/master/simulador', label: 'Simulador', icon: FlaskConical },
  { to: '/master/auditoria', label: 'Auditoria', icon: ScrollText },
  { to: '/master/configuracoes', label: 'Parâmetros', icon: Settings },
]

export function MasterFrame({ children }: { children: ReactNode }) {
  const badge = <span className="rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white">MASTER</span>
  return (
    <PanelShell tone="dark" navLabel="Menu MASTER" title="Painel MASTER" subtitle="Exemplo (Storybook)"
      groups={[{ label: 'Plataforma', items: MASTER_ITEMS }]} shortcuts={MASTER_ITEMS.slice(0, 4)}
      brand={<div className="px-4 py-4"><span className="inline-flex min-h-11 items-center gap-2"><Logo tone="dark" size="sm" />{badge}</span>
        <p className="mt-1 text-xs text-stone-400">Exemplo (Storybook)</p></div>}
      brandCompact={<span className="grid size-11 place-items-center"><LogoMark tone="dark" className="h-6" /></span>}
      footer={[{ label: 'Estabelecimentos (painel)', icon: Store, to: '/app' }, { label: 'Sair', icon: LogOut, onClick: () => {} }]}>
      {children}
    </PanelShell>
  )
}

export function ThemeFrame({ theme, fullscreen, children }: { theme: Theme; fullscreen?: boolean; children: ReactNode }) {
  if (theme === 'escuro') return <MasterFrame>{children}</MasterFrame>
  if (theme === 'noturno') return <div className="min-h-dvh bg-night-950 p-4 text-night-text sm:p-6">{children}</div>
  return <div className={fullscreen ? 'min-h-dvh bg-paper' : 'min-h-dvh bg-paper p-4 text-ink sm:p-6'}>{children}</div>
}
