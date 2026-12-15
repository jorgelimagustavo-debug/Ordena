// Storybook do ORDENA® (Etapa 3): catálogo vivo do Design System, sem Supabase.
// Usa o mesmo vite.config.ts do app (React + Tailwind 4 + alias "@"), então os tokens e as fontes são os reais.
// Só no Storybook: @/lib/supabase e @/lib/tenant são trocados por módulos de exemplo (nenhuma chamada de rede),
// e nenhuma variável de ambiente do projeto é lida (envDir aponta para uma pasta sem .env).
import { fileURLToPath } from 'node:url'
import type { StorybookConfig } from '@storybook/react-vite'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

const config: StorybookConfig = {
  framework: { name: '@storybook/react-vite', options: {} },
  stories: ['../stories/**/*.mdx', '../stories/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  // Tabela automática de props desligada: com TypeScript 7 o Storybook 11 pede trocar o pacote "typescript"
  // do projeto por TS 6, o que mexeria no toolchain do build de produção. Os controles vêm de args/argTypes.
  typescript: { reactDocgen: false },
  async viteFinal(cfg) {
    const { mergeConfig } = await import('vite')
    const current = cfg.resolve?.alias
    const list = Array.isArray(current) ? current : Object.entries(current ?? {}).map(([find, replacement]) => ({ find, replacement: replacement as string }))
    // src/index.css tira stories/ e .storybook/ do escaneamento do Tailwind (o CSS de produção não muda);
    // só no Storybook essas duas linhas são removidas, para as classes usadas nas histórias existirem aqui.
    const storySources = {
      name: 'ordena:storybook-tailwind-sources',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        if (!id.split('?')[0].endsWith('/src/index.css')) return null
        return { code: code.replace(/^@source not "\.\.\/(stories|\.storybook)";$/gm, ''), map: null }
      },
    }
    return mergeConfig({ ...cfg, plugins: [storySources, ...(cfg.plugins ?? [])], resolve: { ...cfg.resolve, alias: [] } }, {
      envDir: here('./mocks'), // pasta sem .env: chaves do Supabase nunca entram no Storybook
      resolve: {
        alias: [
          { find: /^@\/lib\/supabase$/, replacement: here('./mocks/supabase.ts') },
          { find: /^@\/lib\/tenant$/, replacement: here('./mocks/tenant.tsx') },
          ...list,
        ],
      },
    })
  },
}

export default config
