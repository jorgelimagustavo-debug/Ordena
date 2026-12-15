// Configuração do Playwright Test (Etapa 2 da evolução da engenharia).
// A bateria oficial continua em scripts/e2e-*.mjs até cada suíte migrada ter o mesmo número de verificações.
// Variáveis (nenhum segredo aqui): BASE_URL, ENV_FILE (arquivo com as chaves PÚBLICAS do Supabase; padrão .env.local),
// QA_SLUG + QA_OWNER_FILE (loja e conta de QA, arquivo fora do repositório). Detalhes em tests/e2e/README.md.
import { defineConfig, devices } from '@playwright/test'
import type { Layout } from './tests/e2e/helpers/fixtures'

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')

// Os perfis de iPhone/iPad usam o Chromium instalado (revisão 1243, a mesma da 1.63.0), como a bateria atual.
const chromium = (name: keyof typeof devices) => ({ ...devices[name], browserName: 'chromium' as const, deviceScaleFactor: 1 })
const layout = (l: Layout) => ({ layout: l })

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  outputDir: './test-results',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0, // sem repetição automática: instabilidade tem de aparecer, não ser escondida
  workers: process.env.CI ? 2 : 3,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['./tests/e2e/helpers/checks-reporter.ts'],
  ],
  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, ...layout('desktop') } },
    { name: 'iphone-13', use: { ...chromium('iPhone 13'), ...layout('mobile') } },
    { name: 'iphone-se', use: { ...chromium('iPhone SE (3rd gen)'), ...layout('mobile') } },
    // tablets: só a navegação dos painéis (trilho no retrato, barra lateral na paisagem)
    { name: 'ipad-mini', testMatch: '**/nav.spec.ts', use: { ...chromium('iPad Mini'), ...layout('rail') } },
    { name: 'ipad-pro-11', testMatch: '**/nav.spec.ts', use: { ...chromium('iPad Pro 11'), ...layout('rail') } },
    { name: 'ipad-mini-paisagem', testMatch: '**/nav.spec.ts', use: { ...chromium('iPad Mini landscape'), ...layout('desktop') } },
  ],
})
