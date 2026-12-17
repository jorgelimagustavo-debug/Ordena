// ESLint em modo diagnóstico (Etapa 4 da auditoria). Só ferramenta de desenvolvimento: não entra no bundle.
// - erro: o que é defeito real (regras dos hooks, código inalcançável, variável não usada etc.);
// - aviso: regras novas do React Compiler, dependências de efeitos e acessibilidade, para corrigir aos poucos
//   sem reescrever arquivos grandes. `npm run lint` falha só com erros; `npm run lint:report` lista tudo.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import globals from 'globals'

const compilerRules = Object.fromEntries(
  Object.keys(reactHooks.configs['recommended-latest'].rules)
    .filter((r) => r !== 'react-hooks/rules-of-hooks')
    .map((r) => [r, 'warn']),
)
const isOff = (v) => v === 'off' || v === 0 || (Array.isArray(v) && (v[0] === 'off' || v[0] === 0))
const a11yWarn = Object.fromEntries(Object.entries(jsxA11y.flatConfigs.recommended.rules).filter(([, v]) => !isOff(v)).map(([r]) => [r, 'warn']))

export default tseslint.config(
  { ignores: ['dist/', 'storybook-static/', 'playwright-report/', 'test-results/', 'blob-report/', 'node_modules/', 'supabase/functions/', 'sites/', '**/*.d.ts'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    languageOptions: { globals: { ...globals.browser } },
    linterOptions: { reportUnusedDisableDirectives: 'warn' },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      ...compilerRules,
      ...a11yWarn,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    // scripts de Node, testes E2E, configurações e o Storybook
    files: ['scripts/**', 'tests/**', 'supabase/scripts/**', '*.config.ts', '.storybook/**', 'api/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Playwright: `use` das fixtures e o `{}` obrigatório no 1º parâmetro não são hooks do React
    files: ['tests/e2e/**'],
    rules: { 'react-hooks/rules-of-hooks': 'off', 'no-empty-pattern': 'off' },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node } },
  },
)
