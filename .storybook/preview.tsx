// Estilos globais, fontes e provedores do Storybook: os mesmos do app (src/main.tsx e src/index.css).
import type { Decorator, Preview } from '@storybook/react-vite'
import { MemoryRouter } from 'react-router-dom'
import '@fontsource/manrope/latin-400.css'
import '@fontsource/manrope/latin-500.css'
import '@fontsource/manrope/latin-600.css'
import '@fontsource/manrope/latin-700.css'
import '@fontsource/manrope/latin-800.css'
import '@fontsource/plus-jakarta-sans/latin-800.css'
import '../src/index.css' // no Storybook, o plugin de .storybook/main.ts devolve as histórias ao escaneamento do Tailwind
import { ToastProvider } from '@/components/ui'
import { MotionProvider } from '@/components/motion'
import { TenantProvider, type TenantScenario } from '@/lib/tenant' // no Storybook: .storybook/mocks/tenant.tsx
import { ThemeFrame, type Theme } from './frames'

/** Tema escolhido na barra (claro, escuro = MASTER, noturno = home/descoberta). */
const withTheme: Decorator = (Story, ctx) => {
  const theme = (ctx.parameters.theme as Theme | undefined) ?? (ctx.globals.tema as Theme) ?? 'claro'
  return <ThemeFrame theme={theme} fullscreen={ctx.parameters.layout === 'fullscreen'}><Story /></ThemeFrame>
}

/** Plano, permissões e limites de exemplo (parameters.tenant), sem Supabase. */
const withTenant: Decorator = (Story, ctx) => (
  <TenantProvider scenario={ctx.parameters.tenant as TenantScenario | undefined}><Story /></TenantProvider>
)

/** Rotas em memória (links e NavLink funcionam sem sair do Storybook), movimento (Motion) e o host de avisos/confirmações. */
const withApp: Decorator = (Story, ctx) => (
  <MemoryRouter initialEntries={[(ctx.parameters.route as string | undefined) ?? '/master/estabelecimentos']}>
    <MotionProvider><ToastProvider><Story /></ToastProvider></MotionProvider>
  </MemoryRouter>
)

const preview: Preview = {
  // ordem: o primeiro fica por dentro
  decorators: [withTheme, withTenant, withApp],
  globalTypes: {
    tema: {
      description: 'Ambiente visual do ORDENA®',
      toolbar: {
        title: 'Tema',
        icon: 'paintbrush',
        items: [
          { value: 'claro', title: 'Claro (estabelecimento e telas públicas)' },
          { value: 'escuro', title: 'Escuro (painel MASTER)' },
          { value: 'noturno', title: 'Noturno (home e descoberta)' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { tema: 'claro' },
  parameters: {
    layout: 'fullscreen',
    controls: { expanded: true },
    a11y: { test: 'todo' },
    viewport: {
      options: {
        iphone13: { name: 'iPhone 13 (390×844)', styles: { width: '390px', height: '844px' }, type: 'mobile' },
        iphonese: { name: 'iPhone SE (375×667)', styles: { width: '375px', height: '667px' }, type: 'mobile' },
        ipadmini: { name: 'iPad Mini retrato (768×1024)', styles: { width: '768px', height: '1024px' }, type: 'tablet' },
        desktop: { name: 'Desktop (1280×860)', styles: { width: '1280px', height: '860px' }, type: 'desktop' },
      },
    },
    options: {
      storySort: { order: ['Introdução', 'Fundamentos', 'Kit de UI', 'Estados obrigatórios', 'Planos e permissões', 'Navegação', 'Marca', 'Noturno'] },
    },
  },
}

export default preview
